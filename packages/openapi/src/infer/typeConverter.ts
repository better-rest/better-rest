import path from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonSchema } from "@better-rest/core/standard-schema";
import type { JsonSchemaTarget } from "../document.ts";
import {
	ElementFlags,
	SymbolFlags,
	TypeFlags,
	type Project,
	type Symbol,
	type Type,
} from "typescript/async";
import {
	SyntaxKind,
	type ClassDeclaration,
	type InterfaceDeclaration,
	type Node,
	type TypeAliasDeclaration,
} from "typescript/ast";
import {
	isClassDeclaration,
	isInterfaceDeclaration,
	isTypeAliasDeclaration,
} from "typescript/ast/is";

type ObjectSchema = {
	type: "object";
	properties: JsonSchema;
	required: string[];
	additionalProperties?: JsonSchema;
};

type ConvertOptions = {
	/** Whether a single literal such as `true` is a type, and not a value. */
	keepLiterals?: boolean;
	/** Whether the properties are values, wherever their types are declared. */
	areValues?: boolean;
};

export type TypeConverter = {
	$defs: JsonSchema;
	convert: (
		type: Type,
		location: string,
		options?: ConvertOptions,
	) => Promise<JsonSchema>;
	convertProperties: (
		type: Type,
		location: string,
		options?: ConvertOptions,
	) => Promise<ObjectSchema>;
};

type NamedDeclaration =
	| TypeAliasDeclaration
	| InterfaceDeclaration
	| ClassDeclaration;

type NamedType = { name: string; symbol: Symbol };

type PropertyShape = { optional: boolean; type: Type };

// The property that marks a string as a date in JSON.
export const dateMark = "__betterRestDate";

// How many types can be nested in each other, since generic types that contain
// ever larger versions of themselves, such as `Grow<T> = { next?: Grow<T[]> }`,
// have no end. The value is a choice, not a limit of TypeScript. A model linked by
// `Model[] | null` takes three levels, the union, the array and the object, so a
// chain of about 33 different models fits. Recursive types don't count towards it,
// since they become references. Deeper types are documented as `{}`, with a warning.
const maxDepth = 100;

export const membersOf = async (type: Type): Promise<readonly Type[]> => {
	if (!type.isUnionType()) return [type];
	// The origin keeps the names of the unions inside this one.
	const origin = await type.getOrigin();
	return (origin?.isUnionType() ? origin : type).getTypes();
};

// The core that this package uses, since the router's own package may not depend
// on it. TypeScript's paths have forward slashes on every platform.
export const coreFile = fileURLToPath(
	import.meta.resolve("@better-rest/core"),
).replaceAll("\\", "/");

const isNamedDeclaration = (node: Node): node is NamedDeclaration =>
	isTypeAliasDeclaration(node) ||
	isInterfaceDeclaration(node) ||
	isClassDeclaration(node);

// JSON keeps the types of these values, unless another type changes them.
const isJsonPrimitive = ({ flags }: Type) =>
	(flags &
		(TypeFlags.StringLike | TypeFlags.NumberLike | TypeFlags.BooleanLike)) !==
	0;

const isUndefined = (type: Type) =>
	(type.flags & (TypeFlags.Undefined | TypeFlags.Void)) !== 0;

export const createTypeConverter = (
	project: Project,
	target: JsonSchemaTarget,
	onWarning: (message: string) => void,
): TypeConverter => {
	const { checker, program } = project;
	// The directory of better-rest's own types, when it isn't in `node_modules`.
	// Declarations have lowercase paths where the file system ignores case.
	const corePath = program.getCanonicalFileName(path.posix.dirname(coreFile));
	const isOpenApi30 = target === "openapi-3.0";
	const nullSchema: JsonSchema = isOpenApi30
		? { nullable: true, enum: [null] }
		: { type: "null" };
	const $defs: JsonSchema = {};
	const definitionKeys = new Map<number, string>();
	// Unnamed types that are being converted. One that contains itself gets a
	// definition.
	const converting: number[] = [];

	const isFromLibrary = ({ declarations }: Symbol) =>
		declarations.some(
			({ path }) =>
				/\/node_modules\/|\/lib\.[^/]*d\.ts$/.test(path) ||
				path.startsWith(corePath),
		);

	const reference = (key: string) => ({
		$ref: `#/$defs/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
	});

	const define = (type: Type, name: string) => {
		let key = name;
		for (let n = 2; Object.hasOwn($defs, key); n++) key = `${name}${n}`;
		$defs[key] = {};
		definitionKeys.set(type.id, key);
		return key;
	};

	const unsupported = async (type: Type, location: string) => {
		onWarning(
			`${location}: the type ${await checker.typeToString(type)} is documented as {}.`,
		);
		return {};
	};

	const documentation = async (symbol: Symbol): Promise<JsonSchema> => {
		const description = await symbol.getDocumentationComment(checker);
		const tags = await symbol.getJsDocTags(checker);
		return {
			...(description && { description }),
			...(tags.some(({ name }) => name === "deprecated") && {
				deprecated: true,
			}),
		};
	};

	const rootOf = async (property: Symbol) =>
		(await checker.getRootSymbols(property))[0] ?? property;

	const propertiesOf = async (type: Type) =>
		// The names of symbol keys start with `__@`.
		(await type.getProperties()).filter(({ name }) => !name.startsWith("__@"));

	const isFunction = async (property: Symbol) => {
		const type = await checker.getNonNullableType(
			await checker.getTypeOfSymbol(property),
		);
		return (await type.getCallSignatures()).length > 0;
	};

	const shapeOf = async (property: Symbol): Promise<PropertyShape> => ({
		optional: (property.flags & SymbolFlags.Optional) !== 0,
		type: await checker.getTypeOfSymbol(property),
	});

	const declaredProperties = new Map<
		Node,
		Promise<{ symbol: Symbol; shapes: ReadonlyMap<number, PropertyShape> }>
	>();

	const readDeclaredProperties = async (declaration: NamedDeclaration) => {
		const symbol = await checker.getSymbolOfDeclaration(declaration);
		const type = await checker.getDeclaredTypeOfSymbol(symbol);
		const shapes = new Map<number, PropertyShape>();
		for (const property of await propertiesOf(type)) {
			// JSON leaves functions out.
			if (await isFunction(property)) continue;
			const { id } = await rootOf(property);
			shapes.set(id, await shapeOf(property));
		}
		return { symbol, shapes };
	};

	// `InferClientResponse` maps types to what JSON turns them into, which loses
	// their names. Their properties still lead to the declaration, whose name fits
	// only when it declares the same properties, which `Pick` and types such as
	// `{ [K in keyof T]: T[K] | null }` change.
	const findDeclaration = async (type: Type): Promise<Symbol | undefined> => {
		const roots = new Map<Symbol, PropertyShape>();
		for (const property of await propertiesOf(type)) {
			roots.set(await rootOf(property), await shapeOf(property));
		}
		const candidates = new Set<NamedDeclaration>();
		for (const { valueDeclaration } of roots.keys()) {
			let node: Node | undefined = await valueDeclaration?.resolve(project);
			while (node && !isNamedDeclaration(node)) node = node.parent;
			if (node) candidates.add(node);
		}
		for (const candidate of candidates) {
			let declared = declaredProperties.get(candidate);
			if (!declared) {
				declared = readDeclaredProperties(candidate);
				declaredProperties.set(candidate, declared);
			}
			const { symbol, shapes } = await declared;
			if (
				shapes.size === roots.size &&
				[...roots].every(([{ id }, { optional, type }]) => {
					const shape = shapes.get(id);
					return (
						shape?.optional === optional &&
						(!isJsonPrimitive(shape.type) || shape.type.id === type.id)
					);
				})
			) {
				return symbol;
			}
		}
		return undefined;
	};

	const nameOf = async (type: Type): Promise<NamedType | undefined> => {
		const alias = await type.getAliasSymbol();
		const typeArguments = alias ? await type.getAliasTypeArguments() : [];
		// Generic library types such as `Pick` and `z.infer` say nothing about the
		// content.
		if (alias && !(typeArguments.length > 0 && isFromLibrary(alias))) {
			const names = [alias.name];
			for (const argument of typeArguments) {
				const name = argument.isIntrinsicType()
					? argument.intrinsicName
					: (await nameOf(argument))?.name;
				if (name) names.push(name);
			}
			return { name: names.join("_"), symbol: alias };
		}
		if (!type.isObjectType() && !type.isIntersectionType()) return undefined;
		const symbol = await findDeclaration(type);
		return symbol && { name: symbol.name, symbol };
	};

	const nullable = (schemas: readonly JsonSchema[]): JsonSchema => {
		if (!isOpenApi30) return { anyOf: [...schemas, nullSchema] };
		const [schema] = schemas;
		// OpenAPI 3.0 ignores what is next to a `$ref`.
		if (schemas.length !== 1 || !schema || "$ref" in schema) {
			return {
				nullable: true,
				...(schemas.length > 0 && {
					[schemas.length === 1 ? "allOf" : "anyOf"]: schemas,
				}),
			};
		}
		return {
			...schema,
			nullable: true,
			...(Array.isArray(schema.enum) && { enum: [...schema.enum, null] }),
		};
	};

	const combine = (schemas: readonly JsonSchema[]): JsonSchema => {
		const unique = [
			...new Map(schemas.map((s) => [JSON.stringify(s), s])).values(),
		];
		const others = unique.filter(
			(schema) => JSON.stringify(schema) !== JSON.stringify(nullSchema),
		);
		if (others.length < unique.length && others.length > 0) {
			return nullable(others);
		}
		return unique.length === 1 ? unique[0]! : { anyOf: unique };
	};

	const convertUnion = async (type: Type, location: string) => {
		const values = new Map<string, unknown[]>();
		const schemas: JsonSchema[] = [];
		for (const member of await membersOf(type)) {
			if (isUndefined(member)) continue;
			if (member.isLiteralType() && typeof member.value !== "bigint") {
				const { value } = member;
				values.set(typeof value, [...(values.get(typeof value) ?? []), value]);
				continue;
			}
			// Literals tell the members of a union apart.
			schemas.push(await convert(member, location, { keepLiterals: true }));
		}
		for (const [valueType, literals] of values) {
			schemas.push(
				valueType === "boolean" && literals.length === 2
					? { type: "boolean" }
					: { type: valueType, enum: literals },
			);
		}
		return combine(schemas);
	};

	const convertArray = async (type: Type, location: string) => {
		const items = `${location}[]`;
		const elements = type.isTypeReference()
			? await checker.getTypeArguments(type)
			: [];
		const convertElement = async (element: Type) => {
			// JSON has `null` for `undefined` in arrays.
			const schema = await convert(element, items, {
				keepLiterals: !type.isTupleType(),
			});
			const members = await membersOf(element);
			return members.some(isUndefined) && !isUndefined(element)
				? combine([schema, nullSchema])
				: schema;
		};
		if (!type.isTupleType()) {
			return { type: "array", items: await convertElement(elements[0]!) };
		}

		const { readonly, elementFlags } = await type.getTarget();
		const schemas: JsonSchema[] = [];
		for (const element of elements) schemas.push(await convertElement(element));
		// Handlers infer `[user]` as a readonly tuple with one element, so readonly
		// tuples are documented as arrays of any length.
		if (readonly) {
			return { type: "array", items: schemas.length ? combine(schemas) : {} };
		}
		const isVariable = (flags: ElementFlags | undefined) =>
			((flags ?? 0) & (ElementFlags.Rest | ElementFlags.Variadic)) !== 0;
		const minItems = elementFlags.filter(
			(flags) => flags & ElementFlags.Required,
		).length;
		const restIndex = elementFlags.findIndex(isVariable);
		const length = {
			minItems,
			...(restIndex === -1 && { maxItems: schemas.length }),
		};
		// `prefixItems` can describe a rest element only at the end.
		const hasInnerRest = restIndex !== -1 && restIndex < schemas.length - 1;
		if (isOpenApi30 || hasInnerRest) {
			return {
				type: "array",
				items: schemas.length ? combine(schemas) : {},
				...length,
			};
		}
		return {
			type: "array",
			prefixItems: restIndex === -1 ? schemas : schemas.slice(0, restIndex),
			...(restIndex !== -1 && { items: schemas[restIndex] }),
			...length,
		};
	};

	const convertProperties: TypeConverter["convertProperties"] = async (
		type,
		location,
		{ keepLiterals, areValues } = {},
	) => {
		const properties: JsonSchema = {};
		const required: string[] = [];
		for (const property of await propertiesOf(type)) {
			const root = await rootOf(property);
			const propertyType = await checker.getTypeOfSymbol(property);
			if (isUndefined(propertyType)) continue;
			const kind = root.valueDeclaration?.kind;
			const isValue =
				areValues ||
				kind === SyntaxKind.PropertyAssignment ||
				kind === SyntaxKind.ShorthandPropertyAssignment;
			const schema = await convert(
				propertyType,
				`${location}.${property.name}`,
				{
					keepLiterals:
						!isValue || (keepLiterals && propertyType.isLiteralType()),
				},
			);
			const described = await documentation(root);
			properties[property.name] =
				isOpenApi30 && "$ref" in schema && Object.keys(described).length > 0
					? { ...described, allOf: [schema] }
					: { ...schema, ...described };
			const members = await membersOf(propertyType);
			if (
				!(property.flags & SymbolFlags.Optional) &&
				!members.some(isUndefined)
			) {
				required.push(property.name);
			}
		}
		return { type: "object", properties, required };
	};

	const convertObject = async (
		type: Type,
		location: string,
		options: ConvertOptions,
	) => {
		const { properties, required } = await convertProperties(
			type,
			location,
			options,
		);
		const values: JsonSchema[] = [];
		for (const { keyType, valueType } of await type.getIndexInfos()) {
			if (keyType.flags & TypeFlags.ESSymbol) continue;
			values.push(
				await convert(valueType, `${location}[key]`, { keepLiterals: true }),
			);
		}
		return {
			type: "object",
			...(Object.keys(properties).length > 0 && { properties }),
			...(required.length > 0 && { required }),
			...(values.length > 0 && { additionalProperties: combine(values) }),
		};
	};

	const convertStructure = async (
		type: Type,
		location: string,
		options: ConvertOptions,
	): Promise<JsonSchema> => {
		if (type.isUnionType()) return convertUnion(type, location);
		if (type.isTupleType() || (await checker.isArrayType(type))) {
			return convertArray(type, location);
		}
		if (type.isIntersectionType()) {
			// Branded primitives, such as `string & { brand: "id" }`.
			const primitive = (await type.getTypes()).find(
				({ flags }) => flags & TypeFlags.Primitive,
			);
			if (await checker.getPropertyOfType(type, dateMark)) {
				return { type: "string", format: "date-time" };
			}
			if (primitive) return convert(primitive, location, options);
		}
		if ((await type.getCallSignatures()).length > 0) {
			return unsupported(type, location);
		}
		return convertObject(type, location, options);
	};

	const convertPrimitive = async (
		type: Type,
		location: string,
		{ keepLiterals }: ConvertOptions,
	): Promise<JsonSchema> => {
		const { flags } = type;
		if (flags & TypeFlags.Unknown) return {};
		if (type.isLiteralType() && typeof type.value !== "bigint") {
			const { value } = type;
			return { type: typeof value, ...(keepLiterals && { enum: [value] }) };
		}
		if (flags & TypeFlags.StringLike) return { type: "string" };
		// Without a format, some generators use a smaller type, such as Go's float32.
		if (flags & TypeFlags.NumberLike) {
			return { type: "number", format: "double" };
		}
		if (flags & TypeFlags.BooleanLike) return { type: "boolean" };
		if (flags & (TypeFlags.Null | TypeFlags.Undefined | TypeFlags.Void)) {
			return nullSchema;
		}
		if (flags & TypeFlags.NonPrimitive) return { type: "object" };
		return unsupported(type, location);
	};

	const convert: TypeConverter["convert"] = async (
		type,
		location,
		options = {},
	) => {
		const isStructure =
			type.isObjectType() || type.isUnionType() || type.isIntersectionType();
		if (!isStructure || type.flags & TypeFlags.Boolean) {
			return convertPrimitive(type, location, options);
		}
		const existing = definitionKeys.get(type.id);
		if (existing) return reference(existing);
		const visits = converting.filter((id) => id === type.id).length;
		// An array inside itself usually is a list of a recursive type, which has
		// its own definition.
		if (visits > ((await checker.isArrayType(type)) ? 1 : 0)) {
			return reference(define(type, "__schema0"));
		}
		if (converting.length > maxDepth) return unsupported(type, location);

		const named = await nameOf(type);
		const key = named && define(type, named.name);
		converting.push(type.id);
		const schema = await convertStructure(type, location, {
			keepLiterals: options.keepLiterals || named !== undefined,
		});
		converting.pop();
		const definition = definitionKeys.get(type.id);
		if (!definition) return schema;
		$defs[definition] = {
			...schema,
			...(key && named && (await documentation(named.symbol))),
		};
		return reference(definition);
	};

	return { $defs, convert, convertProperties };
};
