import { mountPrefix, type AbsolutePath } from "@better-rest/core/contract";

export function readRequestPathname(url: string): string {
	const queryStart = url.indexOf("?");
	const pathEnd = queryStart === -1 ? url.length : queryStart;
	const pathStart = url.startsWith("/")
		? 0
		: url.indexOf("/", url.indexOf("//") + 2);
	return pathStart === -1 || pathStart > pathEnd
		? "/"
		: url.slice(pathStart, pathEnd);
}

export function stripMountPath(
	pathname: string,
	mountPath: AbsolutePath,
): string | undefined {
	const prefix = mountPrefix(mountPath) ?? "";
	if (!pathname.startsWith(prefix)) return undefined;
	if (pathname.length === prefix.length) return "/";
	return pathname[prefix.length] === "/"
		? pathname.slice(prefix.length)
		: undefined;
}
