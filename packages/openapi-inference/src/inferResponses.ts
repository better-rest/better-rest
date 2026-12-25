import path from "node:path";
import {
	API,
	flattenDiagnosticMessage,
	TypeFlags,
	type Checker,
	type Program,
	type RawCompilerOptions,
	type Type,
} from "typescript/async";
import type { CreateOpenApiDocumentOptions } from "@better-rest/core";
import {
	createTypeConverter,
	membersOf,
	type JsonSchema,
	type JsonSchemaTarget,
	type TypeConverter,
} from "./typeConverter.ts";

/** The inferred responses of each route, as plain data that can be saved as JSON. */
export type InferredResponses = NonNullable<
	CreateOpenApiDocumentOptions["inferredResponses"]
>;

type InferredResponse = InferredResponses["routes"][string][string];

/** Options of `inferResponses()`. */
export type InferResponsesOptions = {
	/** The name of the exported router. Defaults to `"router"`. */
	exportName?: string;
	/** Defaults to `"draft-2020-12"`, which OpenAPI 3.1 and later use. */
	target?: JsonSchemaTarget;
	/** Receives each type that can't be converted. Defaults to `console.warn`. */
	onWarning?: (message: string) => void;
};

// Codes of imports that can't be resolved, whose types would silently become `any`.
const unresolvedImportCodes = new Set([2305, 2307, 2614, 2724, 2792, 7016]);

const assertImportsResolve = async (program: Program) => {
	const diagnostics = await program.getSemanticDiagnostics();
	const unresolved = diagnostics.filter(({ code }) =>
		unresolvedImportCodes.has(code),
	);
	if (unresolved.length === 0) return;
	const messages = unresolved.map(
		(diagnostic) =>
			`${diagnostic.fileName ?? ""}: ${flattenDiagnosticMessage(diagnostic, "\n")}`,
	);
	throw new Error(
		`Responses can't be inferred with unresolved imports:\n${messages.join("\n")}`,
	);
};

// The media type of a body that isn't JSON. `undefined` is known only when the
// response is sent.
const binaryTypes: Record<string, string | undefined> = {
	Blob: undefined,
	File: undefined,
	FormData: "multipart/form-data",
	URLSearchParams: "application/x-www-form-urlencoded",
	ArrayBuffer: "application/octet-stream",
	ArrayBufferView: "application/octet-stream",
	Buffer: "application/octet-stream",
	DataView: "application/octet-stream",
	Uint8Array: "application/octet-stream",
	ReadableStream: "application/octet-stream",
	AsyncIterable: "application/octet-stream",
};

const createResponseReader = (
	checker: Checker,
	converter: TypeConverter,
	isOpenApi30: boolean,
) => {
	const propertyType = (type: Type, name: string) =>
		checker.getTypeOfPropertyOfType(type, name);

	const readHeaders = async (type: Type, location: string) => {
		const variants: Awaited<ReturnType<TypeConverter["convertProperties"]>>[] =
			[];
		for (const member of await membersOf(type)) {
			variants.push(
				await converter.convertProperties(member, location, {
					areValues: true,
				}),
			);
		}
		const properties: JsonSchema = Object.assign(
			{},
			...variants.map((variant) => variant.properties),
		);
		const required = Object.keys(properties).filter((name) =>
			variants.every((variant) => variant.required.includes(name)),
		);
		// The value of `content-type` is the body's media type, so it is kept.
		const contentType = await propertyType(type, "content-type");
		if (contentType) {
			properties["content-type"] = await converter.convert(
				contentType,
				`${location}.content-type`,
				{ keepLiterals: true },
			);
		}
		return { properties, required };
	};

	return async (type: Type, location: string): Promise<InferredResponse> => {
		const headersType = await propertyType(type, "headers");
		const headers = headersType
			? await readHeaders(headersType, `${location} headers`)
			: { properties: {}, required: [] };
		const response = (content: InferredResponse): InferredResponse => ({
			...content,
			...(Object.keys(headers.properties).length > 0 && {
				headers: { type: "object", ...headers },
			}),
		});

		const body = await propertyType(type, "body");
		if (!body || body.flags & TypeFlags.Undefined) return response({});
		const symbolName = (await body.getSymbol())?.name;
		if (symbolName === "AsyncIterable" && body.isTypeReference()) {
			const [event] = await checker.getTypeArguments(body);
			const data = event && (await propertyType(event, "data"));
			if (data) {
				return response({
					sse: await converter.convert(data, `${location} event`),
				});
			}
		}
		if (symbolName !== undefined && symbolName in binaryTypes) {
			const mediaType = binaryTypes[symbolName];
			headers.properties["content-type"] ??= mediaType
				? { type: "string", enum: [mediaType] }
				: { type: "string" };
			return response({
				body: isOpenApi30 ? { type: "string", format: "binary" } : {},
			});
		}
		return response({
			body: await converter.convert(body, `${location} body`),
		});
	};
};

/**
 * Infers the responses of routes that don't define them, from the TypeScript
 * types of their handlers.
 *
 * @remarks Experimental. Pass the result to `createOpenApiDocument()` as
 * `inferredResponses`. It needs TypeScript and the source files, so generate it
 * at build time.
 */
export async function inferResponses(
	file: string,
	options: InferResponsesOptions = {},
): Promise<InferredResponses> {
	const {
		exportName = "router",
		target = "draft-2020-12",
		onWarning = console.warn,
	} = options;
	const routerFile = path.resolve(file);
	const directory = path.dirname(routerFile);
	const api = new API({ cwd: directory });
	try {
		const opened = await api.createSnapshot({ openFiles: [routerFile] });
		const configured = await opened.getDefaultProjectForFile(routerFile);
		if (!configured) throw new Error(`TypeScript can't open ${routerFile}.`);
		const { program } = configured;

		// A program with only the router and what it imports, plus the project's
		// ambient types. The added file exists only in memory.
		const typesFile = path.join(directory, "better-rest-inferred-responses.ts");
		const snapshot = await api.createSnapshot({
			fileSystem: {
				kind: "layer",
				files: {
					[typesFile]: `import type { InferClientResponse } from "@better-rest/server";
import type { ${exportName} as router } from "./${path.basename(routerFile)}";
export type Responses = InferClientResponse<typeof router>;`,
				},
			},
			createPrograms: [
				{
					rootFiles: [
						typesFile,
						...program
							.getRootFileNames()
							.filter((name) => /\.d\.[cm]?ts$/.test(name)),
					],
					compilerOptions: program.getCompilerOptions() as RawCompilerOptions,
				},
			],
		});
		const [routerProgram] = snapshot.operation.createdPrograms;
		await assertImportsResolve(routerProgram);

		const project = routerProgram.getProject();
		const { checker } = project;
		const module = await checker.getSymbolOfSourceFile(typesFile);
		const [symbol] = module ? await checker.getExportsOfModule(module) : [];
		if (!symbol) throw new Error(`TypeScript can't read ${routerFile}.`);

		const converter = createTypeConverter(project, target, onWarning);
		const readResponse = createResponseReader(
			checker,
			converter,
			target === "openapi-3.0",
		);
		const routes: InferredResponses["routes"] = {};
		const visit = async (type: Type, routePath: readonly string[]) => {
			const key = routePath.join(".");
			const members = await membersOf(type);
			const statuses = await Promise.all(
				members.map((member) =>
					checker.getTypeOfPropertyOfType(member, "status"),
				),
			);
			// A route's type is its responses. In the tree, `status` could only be
			// another route.
			if (statuses.some((status) => status?.isNumberLiteralType())) {
				const responses: InferredResponses["routes"][string] = {};
				for (const [index, member] of members.entries()) {
					const status = statuses[index];
					if (!status?.isNumberLiteralType()) continue;
					responses[status.value] = await readResponse(
						member,
						`${key} ${status.value}`,
					);
				}
				routes[key] = responses;
				return;
			}
			// Handlers that return `any` or a `Response` can send any status.
			if (
				statuses.some((status) => status && status.flags & TypeFlags.Number)
			) {
				onWarning(
					`${key}: the handler returns any or a Response, so its responses aren't documented.`,
				);
				return;
			}
			if (!type.isObjectType()) return;
			for (const property of await type.getProperties()) {
				await visit(await checker.getTypeOfSymbol(property), [
					...routePath,
					property.name,
				]);
			}
		};
		await visit(await checker.getDeclaredTypeOfSymbol(symbol), []);
		return { routes, $defs: converter.$defs };
	} finally {
		await api.close();
	}
}
