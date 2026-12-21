import { readRequestPathname, stripMountPath } from "./requestUrl.ts";

describe("readRequestPathname", () => {
	it("reads the path without normalizing it", () => {
		expect(readRequestPathname("/users/1?a=1&b=x+y")).toBe("/users/1");
		expect(readRequestPathname("//users/1")).toBe("//users/1");
		expect(readRequestPathname("/a/../%2e%2e/b")).toBe("/a/../%2e%2e/b");
	});
});

describe("stripMountPath", () => {
	it("removes the mount path at a segment boundary", () => {
		expect(stripMountPath("/api/users", "/api")).toBe("/users");
		expect(stripMountPath("/api", "/api")).toBe("/");
		expect(stripMountPath("/apix/users", "/api")).toBeUndefined();
	});
});
