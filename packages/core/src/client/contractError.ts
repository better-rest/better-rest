export const contractError = (message: string, cause?: unknown) =>
	new Error(message, cause === undefined ? undefined : { cause });

export const contractMismatch = "Response did not match the route contract.";
