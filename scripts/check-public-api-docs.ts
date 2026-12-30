import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
	getLeadingCommentRanges,
	isExportDeclaration,
	isFunctionDeclaration,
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

const formatPath = (root: string, filePath: string) =>
	path.relative(root, filePath).replaceAll(path.sep, "/");

const readJson = (filePath: string) =>
	JSON.parse(fs.readFileSync(filePath, "utf8"));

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

const getEntryPoints = (packageJson: Record<string, unknown>) => {
	const exportsField = packageJson.exports;

	if (typeof exportsField === "string") {
		return [[".", exportsField]] as const;
	}

	if (typeof exportsField !== "object" || exportsField === null) {
		return [];
	}

	const publicPaths = new Set([
		".",
		...(publicSubpaths[packageJson.name as string] ?? []),
	]);

	return Object.entries(exportsField).filter(
		(entry): entry is [string, string] =>
			publicPaths.has(entry[0]) && typeof entry[1] === "string",
	);
};

const getLeadingCommentText = (node: Node, sourceFile: SourceFile) => {
	const comments = getLeadingCommentRanges(sourceFile.text, node.pos) ?? [];

	return comments
		.map((comment) => sourceFile.text.slice(comment.pos, comment.end))
		.find((comment) => comment.startsWith("/**"));
};

const getNodeWithDocComment = (declaration: Declaration) => {
	const sourceFile = declaration.getSourceFile();
	let node: Node | undefined = declaration;

	while (node && !isSourceFile(node)) {
		if (getLeadingCommentText(node, sourceFile)) {
			return node;
		}

		node = node.parent;
	}

	return undefined;
};

const getDeclarations = (project: Project, symbol: Symbol) =>
	symbol.declarations.flatMap((handle) => handle.resolve(project) ?? []);

const hasDocComment = (declarations: readonly Declaration[]) =>
	declarations.some((declaration) =>
		Boolean(getNodeWithDocComment(declaration)),
	);

type Package = {
	packageDir: string;
	project: Project;
	entryPoints: readonly { name: string; entryPath: string }[];
};

const getStatement = (node: Node): Node =>
	isSourceFile(node.parent) ? node : getStatement(node.parent);

const getKey = (node: Node) => `${node.getSourceFile().fileName}:${node.pos}`;

// Copied unchanged from the Standard Schema spec.
const vendoredFile = "standardSchema.ts";

// Server exports some of core's declarations that core doesn't, so these are
// collected from every package.
const getPublicStatements = ({ project, entryPoints }: Package) =>
	entryPoints
		.flatMap(
			({ entryPath }) => project.checker.getSymbolOfSourceFile(entryPath) ?? [],
		)
		.flatMap((moduleSymbol) => project.checker.getExportsOfModule(moduleSymbol))
		.map((symbol) =>
			symbol.flags & SymbolFlags.Alias
				? project.checker.getAliasedSymbol(symbol)
				: symbol,
		)
		.flatMap((symbol) => getDeclarations(project, symbol))
		.map((declaration) => getKey(getStatement(declaration)));

// TSDoc marks what users see, so internal declarations use `//`. Members are
// not checked, since those of internal types can show up in public ones.
const checkInternalComments = (
	root: string,
	{ packageDir, project }: Package,
	publicStatements: ReadonlySet<string>,
) =>
	fs
		.globSync("src/**/*.ts", { cwd: packageDir })
		.filter((file) => !/\.test(-d)?\.ts$/.test(file))
		.filter((file) => path.basename(file) !== vendoredFile)
		.flatMap((file) => {
			const sourceFile = project.program.getSourceFile(
				path.join(packageDir, file),
			);
			if (!sourceFile) return [];
			return sourceFile.statements
				.filter(
					(statement) =>
						getLeadingCommentText(statement, sourceFile) &&
						!publicStatements.has(getKey(statement)),
				)
				.map((statement) => {
					const { line } = sourceFile.getLineAndCharacterOfPosition(
						statement.getStart(sourceFile),
					);
					return `${formatPath(root, sourceFile.fileName)}:${line + 1}: internal declarations must not have a TSDoc comment. Remove it, or use \`//\` if it gives a reason the code doesn't show`;
				});
		});

const isRegularFunctionDeclaration = (declarations: readonly Declaration[]) =>
	declarations.some(
		(declaration) =>
			isFunctionDeclaration(declaration) ||
			isFunctionDeclaration(declaration.parent),
	);

const hasCallableValueDeclaration = (
	checker: Checker,
	symbol: Symbol,
	declarations: readonly Declaration[],
) =>
	declarations.some(
		(declaration) =>
			checker.getTypeOfSymbolAtLocation(symbol, declaration).getCallSignatures()
				.length > 0,
	);

const isDeclaredAsVariable = (declarations: readonly Declaration[]) =>
	declarations.some(
		(declaration) =>
			isVariableDeclaration(declaration) ||
			isVariableDeclaration(declaration.parent),
	);

const checkWildcardExports = (
	root: string,
	sourceFile: SourceFile,
	failures: string[],
) => {
	for (const statement of sourceFile.statements) {
		if (!isExportDeclaration(statement)) {
			continue;
		}

		if (!statement.exportClause || isNamespaceExport(statement.exportClause)) {
			const position = sourceFile.getLineAndCharacterOfPosition(
				statement.getStart(sourceFile),
			);

			failures.push(
				`${formatPath(root, sourceFile.fileName)}:${position.line + 1}: entry point exports must name public symbols explicitly`,
			);
		}
	}
};

const checkEntryPoint = (
	root: string,
	packageName: string,
	project: Project,
	entryPath: string,
) => {
	const { checker, program } = project;
	const failures: string[] = [];

	if (!fs.existsSync(entryPath)) {
		failures.push(
			`${formatPath(root, entryPath)}: missing entry point source file`,
		);
		return failures;
	}

	const sourceFile = program.getSourceFile(entryPath);

	if (!sourceFile) {
		failures.push(
			`${formatPath(root, entryPath)}: not included by tsconfig.json`,
		);
		return failures;
	}

	checkWildcardExports(root, sourceFile, failures);

	const moduleSymbol = checker.getSymbolOfSourceFile(entryPath);

	if (!moduleSymbol) {
		failures.push(
			`${formatPath(root, entryPath)}: could not read module exports`,
		);
		return failures;
	}

	for (const exportSymbol of checker.getExportsOfModule(moduleSymbol)) {
		const symbol =
			exportSymbol.flags & SymbolFlags.Alias
				? checker.getAliasedSymbol(exportSymbol)
				: exportSymbol;
		const { name } = exportSymbol;
		const declarations = getDeclarations(project, symbol);

		if (!hasDocComment(declarations)) {
			failures.push(
				`${packageName}: export "${name}" must have a TSDoc comment on its declaration`,
			);
		}

		if (
			symbol.flags & SymbolFlags.Value &&
			hasCallableValueDeclaration(checker, symbol, declarations) &&
			isDeclaredAsVariable(declarations) &&
			!isRegularFunctionDeclaration(declarations)
		) {
			failures.push(
				`${packageName}: export "${name}" must use a regular function declaration`,
			);
		}
	}

	return failures;
};

const loadPackage = (api: API, root: string, packageDir: string): Package => {
	const packageJson = readJson(path.join(packageDir, "package.json"));
	const configPath = path.join(packageDir, "tsconfig.json");
	const snapshot = api.createSnapshot({ openProjects: [configPath] });
	const project = snapshot.getConfiguredProject(configPath);

	if (!project) {
		throw new Error(`Could not load ${formatPath(root, configPath)}`);
	}

	return {
		packageDir,
		project,
		entryPoints: getEntryPoints(packageJson).map(([subpath, target]) => ({
			name: path.posix.join(packageJson.name, subpath),
			entryPath: path.join(packageDir, target),
		})),
	};
};

const checkWorkspace = (root = process.cwd()) => {
	using api = new API({ cwd: root });
	const packagesDir = path.join(root, "packages");

	const packages = fs
		.readdirSync(packagesDir)
		.map((name) => path.join(packagesDir, name))
		.filter((packageDir) =>
			fs.statSync(packageDir, { throwIfNoEntry: false })?.isDirectory(),
		)
		.map((packageDir) => loadPackage(api, root, packageDir));
	const publicStatements = new Set(packages.flatMap(getPublicStatements));

	return packages.flatMap((loaded) => [
		...loaded.entryPoints.flatMap(({ name, entryPath }) =>
			checkEntryPoint(root, name, loaded.project, entryPath),
		),
		...checkInternalComments(root, loaded, publicStatements),
	]);
};

const run = () => {
	const failures = checkWorkspace();

	if (failures.length > 0) {
		console.error("Public API documentation check failed:\n");
		console.error(failures.map((failure) => `- ${failure}`).join("\n"));
		process.exitCode = 1;
	} else {
		console.log("Public API documentation check passed.");
	}
};

run();
