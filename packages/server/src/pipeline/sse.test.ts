import { frameSseStream, sseEvent } from "./sse.ts";

describe("sse", () => {
	it("emits the supported JSON data and metadata frames", async () => {
		async function* values() {
			yield sseEvent({ count: 1 }, { id: "one", event: "update", retry: 100 });
			yield { count: 2 };
		}
		const frames: string[] = [];
		for await (const frame of frameSseStream(values())) frames.push(frame);
		expect(frames).toEqual([
			'id: one\nevent: update\nretry: 100\ndata: {"count":1}\n\n',
			'data: {"count":2}\n\n',
		]);
	});

	it("rejects stream data without a JSON representation", async () => {
		async function* values() {
			yield 1n;
		}
		await expect(
			frameSseStream(values())[Symbol.asyncIterator]().next(),
		).rejects.toThrow();
	});

	it("frames raw data and branded event metadata without interpreting unbranded objects", async () => {
		async function* values() {
			yield { data: "ordinary object" };
			yield sseEvent({ count: 1 }, { id: "", event: "update", retry: 0 });
		}
		const frames: string[] = [];
		for await (const frame of frameSseStream(values())) frames.push(frame);
		expect(frames).toEqual([
			'data: {"data":"ordinary object"}\n\n',
			'id: \nevent: update\nretry: 0\ndata: {"count":1}\n\n',
		]);
	});

	it.each(["\r", "\n"])("rejects an id or event name containing %j", (text) => {
		expect(() => sseEvent(null, { id: text })).toThrow();
		expect(() => sseEvent(null, { event: text })).toThrow();
	});
});
