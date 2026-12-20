export const contractError = (message: string, cause?: unknown) =>
	new Error(message, cause === undefined ? undefined : { cause });
