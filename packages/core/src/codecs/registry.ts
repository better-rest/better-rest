import { defaultBodyCodecs, serializeJson } from "./defaults.ts";
import { normalizeMediaType } from "./operations.ts";
import type { BodyCodec, BodySerializer, IncomingBody } from "./types.ts";

export type BodyCodecRegistry = {
	serialize: BodySerializer;
	// Only custom codecs read the headers, so they can be left out unless
	// `hasCustomDeserializers` is `true`.
	deserialize: (
		body: IncomingBody,
		mediaType: string,
		headers?: Readonly<Record<string, string>>,
	) => unknown;
	jsonIsBuiltIn: boolean;
	hasCustomDeserializers: boolean;
};

const indexGroup = <TOperation>(
	codecs: readonly BodyCodec[],
	operation: (codec: BodyCodec) => TOperation | undefined,
) => {
	const exact = new Map<string, TOperation>();
	const patterns: (readonly [RegExp, TOperation])[] = [];
	for (const codec of codecs) {
		const value = operation(codec);
		if (value === undefined) continue;
		for (const mediaType of codec.mediaTypes) {
			if (typeof mediaType !== "string") patterns.push([mediaType, value]);
			else if (!exact.has(mediaType)) exact.set(mediaType, value);
		}
	}
	return (mediaType: string) =>
		exact.get(mediaType) ??
		patterns.find(([pattern]) => pattern.test(mediaType))?.[1];
};

const findDefaultSerializer = indexGroup(
	defaultBodyCodecs,
	(codec) => codec.serialize,
);
const findDefaultDeserializer = indexGroup(
	defaultBodyCodecs,
	(codec) => codec.deserialize,
);

export function createBodyCodecRegistry(
	codecs: readonly BodyCodec[],
): BodyCodecRegistry {
	const findCustomSerializer = indexGroup(codecs, (codec) => codec.serialize);
	const findCustomDeserializer = indexGroup(
		codecs,
		(codec) => codec.deserialize,
	);
	const findSerializer = (mediaType: string) =>
		findCustomSerializer(mediaType) ?? findDefaultSerializer(mediaType);
	const hasCustomDeserializers = codecs.some((codec) => codec.deserialize);
	const findDeserializer = hasCustomDeserializers
		? (mediaType: string) =>
				findCustomDeserializer(mediaType) ?? findDefaultDeserializer(mediaType)
		: findDefaultDeserializer;

	// The default binary codec matches every media type, so a lookup always finds
	// an operation.
	const serializeJsonBody = findSerializer("application/json")!;
	const resolveSerializer = (contentType: string): BodySerializer =>
		contentType === "application/json"
			? serializeJsonBody
			: findSerializer(normalizeMediaType(contentType))!;

	return {
		serialize: (value, headers) =>
			resolveSerializer(headers["content-type"])(value, headers),
		// Callers pass headers whenever a custom codec could be selected.
		deserialize: (body, mediaType, headers) =>
			findDeserializer(mediaType)!(body, headers!),
		jsonIsBuiltIn: serializeJsonBody === serializeJson,
		hasCustomDeserializers,
	};
}
