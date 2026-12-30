import { frameSseStream, sseEvent } from "./sse.ts";

describe("sse", () => {
	it("frames JSON data, with the metadata of sseEvent() only", async () => {
		async function* values() {
			yield sseEvent({ count: 1 }, { id: "one", event: "update", retry: 100 });
			yield sseEvent(2, { id: "", retry: 0 });
			yield { data: "ordinary object" };
		}
		const frames: string[] = [];
		for await (const frame of frameSseStream(values())) frames.push(frame);
		expect(frames).toEqual([
			'id: one\nevent: update\nretry: 100\ndata: {"count":1}\n\n',
			"id: \nretry: 0\ndata: 2\n\n",
			'data: {"data":"ordinary object"}\n\n',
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

	it.each(["\r", "\n"])("rejects an id or event name containing %j", (text) => {
		expect(() => sseEvent(null, { id: text })).toThrow();
		expect(() => sseEvent(null, { event: text })).toThrow();
	});
});
