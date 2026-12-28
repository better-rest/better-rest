import path from "node:path";
import { pathToFileURL } from "node:url";
import {
	contractRouteEntries,
	type Contract,
} from "@better-rest/core/contract";
import { isObject } from "@better-rest/core/standard-schema";
import {
	createDocument,
	hasUndefinedResponse,
	type CreateOpenApiDocumentOptions,
	type OpenApiDocument,
} from "../document.ts";
import { inferResponses } from "./inferResponses.ts";

/**
 * Options of `generateOpenApiDocument()`.
 *
 * @see {@link https://better-rest.dev/docs/openapi#inferred-responses}
 */
export type GenerateOpenApiDocumentOptions = CreateOpenApiDocumentOptions & {
	/** The name of the file's export with the routes. Defaults to `"router"`. */
	exportName?: string;
	/**
	 * Receives a message for each type that can't be documented. Defaults to
	 * `console.warn`.
	 */
	onWarning?: (message: string) => void;
};

/**
 * Generates an OpenAPI document from the file that exports the routes, and
 * documents the responses that routes don't define from their TypeScript types.
 *
 * @remarks Experimental. It imports the file and needs TypeScript 7.1, so run it
 * at build time. The path is relative to the working directory and defaults to
 * `"router.ts"`.
 *
 * @see {@link https://better-rest.dev/docs/openapi#inferred-responses}
 */
export async function generateOpenApiDocument(
	file = "router.ts",
	options: GenerateOpenApiDocumentOptions = {},
): Promise<OpenApiDocument> {
	const {
		exportName = "router",
		onWarning = console.warn,
		...documentOptions
	} = options;
	const routerFile = path.resolve(file);
	const module: Record<string, unknown> = await import(
		pathToFileURL(routerFile).href
	);
	const router = module[exportName];
	if (!isObject(router)) {
		throw new TypeError(
			`${routerFile} doesn't export routes as ${exportName}.`,
		);
	}
	const contract = router as Contract;
	const inferredResponses = await inferResponses(routerFile, {
		exportName,
		routePaths: [...contractRouteEntries(contract)]
			.filter(({ route }) => hasUndefinedResponse(route))
			.map(({ path }) => path),
		target: documentOptions.openapi?.startsWith("3.0")
			? "openapi-3.0"
			: "draft-2020-12",
		onWarning,
	});
	return createDocument(contract, documentOptions, inferredResponses);
}
