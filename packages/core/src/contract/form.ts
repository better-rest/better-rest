import type { RecordSchema } from "./request.ts";

const formBrand = Symbol("better-rest.form");

/** A form request body declared with {@link form}. */
export type FormBody<TSchema extends RecordSchema = RecordSchema> = {
	readonly [formBrand]: TSchema;
};

/**
 * Defines a request body sent as a form, whose schema receives the fields as an
 * object.
 *
 * @remarks Pass it to `.body()` in place of a body schema. The client takes the
 * object or `FormData`.
 *
 * @see {@link https://better-rest.dev/docs/route-builder#forms}
 */
export function form<const TSchema extends RecordSchema>(
	schema: TSchema,
): FormBody<TSchema> {
	return { [formBrand]: schema };
}

export const isFormBody = (value: object): value is FormBody =>
	formBrand in value;

export const formSchema = (value: FormBody): RecordSchema => value[formBrand];
