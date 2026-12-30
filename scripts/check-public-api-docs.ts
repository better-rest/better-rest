import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
	getLeadingCommentRanges,
	isExportDeclaration,
	isNamespaceExport,
	isSourceFile,
	isVariableDeclaration,
	type Declaration,
	type Node,
	type SourceFile,
} from "typescript/ast";
import {
	API,
	SymbolFlags,
	type Checker,
	type Project,
	type Symbol,
} from "typescript/sync";

// Subpaths that are public API in addition to the package root. Other
// subpaths are internal.
const publicSubpaths: Record<string, readonly string[]> = {
	"@better-rest/openapi": ["./infer"],
	"@better-rest/server": [
		"./body-limit",
		"./cors",
		"./csrf",
		"./node",
		"./tools",
	],
};

type Package = {
	directory: string;
	project: Project;
	entryPoints: readonly { name: string; sourceFile: SourceFile }[];
};

const loadPackage = (api: API, directory: string): Package => {
	const packageJson = JSON.parse(
		fs.readFileSync(path.join(directory, "package.json"), "utf8"),
	);
	const configPath = path.join(directory, "tsconfig.json");
	const project = api
		.createSnapshot({ openProjects: [configPath] })
		.getConfiguredProject(configPath)!;
	return {
		directory,
		project,
		entryPoints: [".", ...(publicSubpaths[packageJson.name] ?? [])].map(
			(subpath) => ({
				name: path.posix.join(packageJson.name, subpath),
				sourceFile: project.program.getSourceFile(
					path.join(directory, packageJson.exports[subpath]),
				)!,
			}),
		),
	};
};

const getExports = (checker: Checker, { fileName }: SourceFile) =>
	checker
		.getExportsOfModule(checker.getSymbolOfSourceFile(fileName)!)
		.map((symbol) => ({
			name: symbol.name,
			symbol:
				symbol.flags & SymbolFlags.Alias
					? checker.getAliasedSymbol(symbol)
					: symbol,
		}));

const getDeclarations = (project: Project, symbol: Symbol): Declaration[] =>
	symbol.declarations.flatMap((handle) => handle.resolve(project) ?? []);

const getStatement = (node: Node): Node =>
	isSourceFile(node.parent) ? node : getStatement(node.parent);

const getKey = (node: Node) => `${node.getSourceFile().fileName}:${node.pos}`;

const hasDocComment = (node: Node) => {
	const { text } = node.getSourceFile();
	return getLeadingCommentRanges(text, node.pos)?.some(({ pos }) =>
		text.startsWith("/**", pos),
	);
};

const locate = (node: Node) => {
	const sourceFile = node.getSourceFile();
	const { line } = sourceFile.getLineAndCharacterOfPosition(
		node.getStart(sourceFile),
	);
	return `${path.relative(process.cwd(), sourceFile.fileName)}:${line + 1}`;
};

const checkEntryPoint = (
	project: Project,
	name: string,
	sourceFile: SourceFile,
) => {
	const { checker } = project;
	const wildcards = sourceFile.statements
		.filter(
			(statement) =>
				isExportDeclaration(statement) &&
				(!statement.exportClause || isNamespaceExport(statement.exportClause)),
		)
		.map(
			(statement) =>
				`${locate(statement)}: entry point exports must name public symbols explicitly`,
		);
	const undocumented = getExports(checker, sourceFile).flatMap((exported) => {
		const declarations = getDeclarations(project, exported.symbol);
		const failures: string[] = [];
		if (!declarations.some((node) => hasDocComment(getStatement(node)))) {
			failures.push("must have a TSDoc comment on its declaration");
		}
		const isFunctionVariable = declarations
			.filter(isVariableDeclaration)
			.some(
				(declaration) =>
					checker
						.getTypeOfSymbolAtLocation(exported.symbol, declaration)
						.getCallSignatures().length > 0,
			);
		if (isFunctionVariable) {
			failures.push("must use a regular function declaration");
		}
		return failures.map(
			(failure) => `${name}: export "${exported.name}" ${failure}`,
		);
	});
	return [...wildcards, ...undocumented];
};

// Copied unchanged from the Standard Schema spec.
const vendoredFile = "standardSchema.ts";

// TSDoc marks what users see, so internal declarations use `//`. Members are
// not checked, since those of internal types can show up in public ones.
const checkInternalComments = (
	{ directory, project }: Package,
	publicStatements: ReadonlySet<string>,
) =>
	fs
		.globSync("src/**/*.ts", { cwd: directory })
		.filter((file) => !/\.test(-d)?\.ts$/.test(file))
		.filter((file) => path.basename(file) !== vendoredFile)
		.flatMap(
			(file) =>
				project.program.getSourceFile(path.join(directory, file))!.statements,
		)
		.filter(
			(statement) =>
				hasDocComment(statement) && !publicStatements.has(getKey(statement)),
		)
		.map(
			(statement) =>
				`${locate(statement)}: internal declarations must not have a TSDoc comment. Remove it, or use \`//\` if it gives a reason the code doesn't show`,
		);

using api = new API({ cwd: process.cwd() });
const packages = fs
	.globSync("packages/*/package.json")
	.map((file) => loadPackage(api, path.resolve(path.dirname(file))));
// Server exports some of core's declarations that core doesn't, so these are
// collected from every package.
const publicStatements = new Set(
	packages.flatMap(({ project, entryPoints }) =>
		entryPoints
			.flatMap(({ sourceFile }) => getExports(project.checker, sourceFile))
			.flatMap(({ symbol }) => getDeclarations(project, symbol))
			.map((declaration) => getKey(getStatement(declaration))),
	),
);
const failures = packages.flatMap((loaded) => [
	...loaded.entryPoints.flatMap(({ name, sourceFile }) =>
		checkEntryPoint(loaded.project, name, sourceFile),
	),
	...checkInternalComments(loaded, publicStatements),
]);

if (failures.length > 0) {
	console.error("Public API documentation check failed:\n");
	console.error(failures.map((failure) => `- ${failure}`).join("\n"));
	process.exitCode = 1;
} else {
	console.log("Public API documentation check passed.");
}
