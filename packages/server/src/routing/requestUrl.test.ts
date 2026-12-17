import { readRequestPathname, stripMountPath } from "./requestUrl.ts";

describe("readRequestPathname", () => {
	it("reads the path without normalizing it", () => {
		expect(readRequestPathname("/users/1?a=1&b=x+y")).toBe("/users/1");
		expect(readRequestPathname("//users/1")).toBe("//users/1");
		expect(readRequestPathname("/a/../%2e%2e/b")).toBe("/a/../%2e%2e/b");
	});

	it("skips the origin of absolute URLs", () => {
		expect(readRequestPathname("http://localhost/users/1?page=2")).toBe(
			"/users/1",
		);
		expect(readRequestPathname("http://localhost?page=2")).toBe("/");
		expect(readRequestPathname("http://localhost")).toBe("/");
	});
});

describe("stripMountPath", () => {
	it("removes the mount path at a segment boundary", () => {
		expect(stripMountPath("/api/users", "/api")).toBe("/users");
		expect(stripMountPath("/api", "/api")).toBe("/");
		expect(stripMountPath("/apix/users", "/api")).toBeUndefined();
	});
});
