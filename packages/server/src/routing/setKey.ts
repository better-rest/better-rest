// Assigning `__proto__` would set the prototype, so it's defined as an ordinary
// key. An object without a prototype would also do, but some schema libraries
// copy those slowly.
export const setKey = <T>(data: Record<string, T>, key: string, value: T) => {
	if (key === "__proto__") {
		Object.defineProperty(data, key, {
			value,
			configurable: true,
			enumerable: true,
			writable: true,
		});
	} else {
		data[key] = value;
	}
};
