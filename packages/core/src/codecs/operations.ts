export function normalizeMediaType(
	contentType: string | undefined | null,
): string {
	if (!contentType) return "";
	const parametersStart = contentType.indexOf(";");
	return (
		parametersStart === -1 ? contentType : contentType.slice(0, parametersStart)
	)
		.trim()
		.toLowerCase();
}

export const isAsyncIterable = (
	value: unknown,
): value is AsyncIterable<unknown> =>
	value !== null &&
	(typeof value === "object" || typeof value === "function") &&
	Symbol.asyncIterator in value;
