// Passed through without being mapped, which recursive types need. Symbols are
// included for types such as `PropertyKey`.
export type JsonValue =
	| string
	| number
	| boolean
	| symbol
	| null
	| undefined
	| readonly JsonValue[]
	| { readonly [key: string]: JsonValue };

// models JSON.stringify()
export type Json<T> = unknown extends T
	? T
	: T extends JsonValue
		? T
		: T extends { toJSON(): infer TJson }
			? Json<TJson>
			: T extends ReadonlyMap<unknown, unknown> | ReadonlySet<unknown>
				? {}
				: T extends readonly unknown[]
					? { [TKey in keyof T]: Json<T[TKey]> }
					: T extends object
						? {
								[
									TKey in keyof T as T[TKey] extends (
										...args: never[]
									) => unknown
										? never
										: TKey
								]: Json<T[TKey]>;
							}
						: T extends void
							? undefined
							: never;
