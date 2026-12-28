import { readRequestPathname } from "./requestUrl.ts";

describe("readRequestPathname", () => {
	it("reads the path without normalizing it", () => {
		expect(readRequestPathname("http://localhost/users/1?a=1&b=x+y")).toBe(
			"/users/1",
		);
		expect(readRequestPathname("http://localhost//users/1")).toBe("//users/1");
		expect(readRequestPathname("http://localhost/a/../%2e%2e/b")).toBe(
			"/a/../%2e%2e/b",
		);
		expect(readRequestPathname("http://localhost?a=/b")).toBe("/");
	});
});
