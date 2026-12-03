import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SyntaxKind, type Node } from "typescript/ast";
import { API } from "typescript/sync";
import { expect, test } from "vitest";

// Snapshots what an editor shows on hover for each declaration in hover.ts,
// so a public type that starts displaying an internal alias fails the test.
// The hovers come from the TypeScript language server that editors run.
const file = path.join(import.meta.dirname, "hover.ts");
const projectDir = path.dirname(import.meta.dirname);

const tsc = path.join(
	path.dirname(
		createRequire(import.meta.url).resolve("typescript/package.json"),
	),
	"bin/tsc",
);

type Position = { line: number; character: number };

// The positions of the names of variables, destructured bindings and type
// aliases, in source order.
const declarationNames = (): Position[] => {
	using api = new API({ cwd: projectDir });
	using source = api.createSourceFileFromFile(file);
	const positions: Position[] = [];
	const visit = (node: Node) => {
		const { parent } = node;
		if (
			node.kind === SyntaxKind.Identifier &&
			(parent.kind === SyntaxKind.VariableDeclaration ||
				parent.kind === SyntaxKind.BindingElement ||
				parent.kind === SyntaxKind.TypeAliasDeclaration) &&
			"name" in parent &&
			parent.name === node
		) {
			positions.push(
				source.sourceFile.getLineAndCharacterOfPosition(
					node.getStart(source.sourceFile),
				),
			);
		}
		node.forEachChild(visit);
	};
	source.sourceFile.forEachChild(visit);
	return positions;
};

// A minimal Language Server Protocol client over stdio.
const startLanguageServer = () => {
	const server = spawn(process.execPath, [tsc, "--lsp", "--stdio"], {
		cwd: projectDir,
	});
	const pending = new Map<number, (result: unknown) => void>();
	let buffer = Buffer.alloc(0);
	let nextId = 0;

	const send = (message: object) => {
		const body = JSON.stringify({ jsonrpc: "2.0", ...message });
		server.stdin.write(
			`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
		);
	};

	server.stdout.on("data", (chunk: Buffer) => {
		buffer = Buffer.concat([buffer, chunk]);
		for (;;) {
			const headerEnd = buffer.indexOf("\r\n\r\n");
			if (headerEnd === -1) return;
			const length = Number(
				/Content-Length: (\d+)/.exec(
					buffer.subarray(0, headerEnd).toString(),
				)?.[1],
			);
			const end = headerEnd + 4 + length;
			if (buffer.length < end) return;
			const message = JSON.parse(
				buffer.subarray(headerEnd + 4, end).toString(),
			);
			buffer = buffer.subarray(end);
			if (message.method !== undefined && message.id !== undefined) {
				// Requests from the server, such as for configuration.
				send({ id: message.id, result: null });
			} else if (message.id !== undefined) {
				pending.get(message.id)?.(message.result);
				pending.delete(message.id);
			}
		}
	});

	const request = <T>(method: string, params: object) =>
		new Promise<T>((resolve) => {
			const id = ++nextId;
			pending.set(id, resolve as (result: unknown) => void);
			send({ id, method, params });
		});
	const notify = (method: string, params: object) => send({ method, params });

	return { request, notify, stop: () => server.kill() };
};

test("hovering declarations shows resolved public types", async () => {
	const positions = declarationNames();
	const server = startLanguageServer();
	try {
		await server.request("initialize", {
			processId: process.pid,
			rootUri: pathToFileURL(projectDir).href,
			capabilities: {
				textDocument: { hover: { contentFormat: ["markdown"] } },
			},
		});
		server.notify("initialized", {});
		const uri = pathToFileURL(file).href;
		server.notify("textDocument/didOpen", {
			textDocument: {
				uri,
				languageId: "typescript",
				version: 1,
				text: fs.readFileSync(file, "utf8"),
			},
		});

		const hovers: string[] = [];
		for (const position of positions) {
			const hover = await server.request<{
				contents: { value: string };
			} | null>("textDocument/hover", { textDocument: { uri }, position });
			// The type is the first code block, before the documentation.
			const type =
				hover && /```\w*\n([\s\S]*?)\n```/.exec(hover.contents.value);
			if (type) hovers.push(type[1]!);
		}

		await expect(hovers.join("\n\n") + "\n").toMatchFileSnapshot(
			"__snapshots__/hover.txt",
		);
	} finally {
		server.stop();
	}
});
