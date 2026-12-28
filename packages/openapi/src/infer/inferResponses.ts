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
import type { JsonSchema } from "@better-rest/core/standard-schema";
import {
	routeKeyOf,
	type InferredResponse,
	type InferredResponses,
	type JsonSchemaTarget,
} from "../document.ts";
import {
	coreFile,
	createTypeConverter,
	dateMark,
	membersOf,
	type TypeConverter,
} from "./typeConverter.ts";

type InferResponsesOptions = {
	exportName: string;
	// The routes to infer, by their paths in the tree.
	routePaths: readonly (readonly string[])[];
	target: JsonSchemaTarget;
	onWarning: (message: string) => void;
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

// Also when it can be missing, such as `Blob | null`.
const isBinary = async (body: Type) => {
	const members = (body.isUnionType() ? await body.getTypes() : [body]).filter(
		({ flags }) => (flags & (TypeFlags.Null | TypeFlags.Undefined)) === 0,
	);
	const symbols = await Promise.all(members.map((type) => type.getSymbol()));
	return (
		symbols.length > 0 &&
		symbols.every((symbol) => symbol && symbol.name in binaryTypes)
	);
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
		if (await isBinary(body)) {
			const mediaType =
				symbolName === undefined ? undefined : binaryTypes[symbolName];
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

export const inferResponses = async (
	routerFile: string,
	{ exportName, routePaths, target, onWarning }: InferResponsesOptions,
): Promise<InferredResponses> => {
	const directory = path.dirname(routerFile);
	const api = new API({ cwd: directory });
	try {
		const opened = await api.createSnapshot({ openFiles: [routerFile] });
		const configured = await opened.getDefaultProjectForFile(routerFile);
		if (!configured) throw new Error(`TypeScript can't open ${routerFile}.`);
		const { program } = configured;

		// A program with only the router and what it imports, plus the project's
		// ambient types. The added file exists only in memory, so marking what dates
		// become in JSON changes no other types.
		const typesFile = path.join(directory, "better-rest-inferred-responses.ts");
		const snapshot = await api.createSnapshot({
			fileSystem: {
				kind: "layer",
				files: {
					[typesFile]: `import type { InferClientResponse } from "${coreFile}";
import type { ${exportName} as router } from "./${path.basename(routerFile)}";
declare global {
	interface Date { toJSON(key?: any): string & { readonly ${dateMark}: true } }
}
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
		const responsesType = await checker.getDeclaredTypeOfSymbol(symbol);
		const routes: InferredResponses["routes"] = {};
		for (const routePath of routePaths) {
			const name = routePath.join(".");
			let type: Type | undefined = responsesType;
			for (const key of routePath) {
				type = type && (await checker.getTypeOfPropertyOfType(type, key));
			}
			const responses: InferredResponses["routes"][string] = {};
			for (const member of type ? await membersOf(type) : []) {
				const status = await checker.getTypeOfPropertyOfType(member, "status");
				if (!status?.isNumberLiteralType()) continue;
				responses[status.value] = await readResponse(
					member,
					`${name} ${status.value}`,
				);
			}
			// Handlers that return `any` or a `Response` can send any status.
			if (Object.keys(responses).length === 0) {
				onWarning(
					`${name}: the responses can't be inferred from the handler, such as when it returns any or a Response.`,
				);
			}
			routes[routeKeyOf(routePath)] = responses;
		}
		return { routes, $defs: converter.$defs };
	} finally {
		await api.close();
	}
};
