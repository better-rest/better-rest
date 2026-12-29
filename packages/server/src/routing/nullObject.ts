// Has no inherited properties, so `__proto__` is an ordinary key.
export const NullObject = function () {} as unknown as new <T>() => Record<
	string,
	T
>;
NullObject.prototype = Object.create(null);
