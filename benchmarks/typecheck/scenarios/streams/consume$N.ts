import { client } from "./client.ts";

export async function run() {
	const notifications = client.notifications$N;
	const messages: string[] = [];
	for await (const event of (await notifications.inferred()).body)
		messages.push(event.data.message);
	for await (const event of (
		await notifications.defined({ query: { since: "1" } })
	).body)
		messages.push(event.data.kind$N);
	for await (const event of (await notifications.events()).body)
		messages.push(String(event.data.count$N));
	return messages;
}
