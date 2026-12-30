import type { IncomingHttpHeaders } from "node:http";

// Node joins repeated headers itself, except `set-cookie`, which is an array.
export const joinHeader = (value: string | string[]) =>
	typeof value === "string" ? value : value.join(", ");

// Unlike `Headers`, it takes any name and value, such as `:path` of HTTP/2.
export class PlainHeaders {
	#values: IncomingHttpHeaders;

	constructor(values: IncomingHttpHeaders) {
		this.#values = values;
	}

	get(name: string): string | null {
		const key = name.toLowerCase();
		const value = Object.hasOwn(this.#values, key)
			? this.#values[key]
			: undefined;
		return value === undefined ? null : joinHeader(value);
	}

	has(name: string): boolean {
		return this.get(name) !== null;
	}

	*[Symbol.iterator](): IterableIterator<[string, string]> {
		for (const name in this.#values) {
			const value = this.#values[name];
			// A framework can remove a header by setting it to `undefined`.
			if (value !== undefined) yield [name, joinHeader(value)];
		}
	}
}
