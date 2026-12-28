import { route } from "@better-rest/server";
import { z } from "zod";
import type { Account } from "./models.ts";

interface User {
	id: string;
	name: string;
	role: "admin" | "member";
	email?: string;
	createdAt: Date;
	deletedAt: Date | null;
}
interface Article extends Pick<User, "id" | "createdAt"> {
	tags: readonly string[];
}
type Page<TItem> = { items: TItem[]; next: string | null };
type Comment = { text: string; author: User; replies: Comment[] };
type Block =
	| { type: "text"; text: string }
	| { type: "image"; url: string; size?: 1 | 2 };

const settings = z.object({
	theme: z.enum(["light", "dark"]),
	limit: z.number().nullable(),
});

const account: Account = {
	id: "1",
	createdAt: new Date(0),
	deletedAt: null,
	logins: [new Date(0)],
};
const user: User = {
	id: "1",
	name: "Ada",
	role: "admin",
	createdAt: new Date(0),
	deletedAt: null,
};
const article: Article = { id: "1", createdAt: new Date(0), tags: ["a"] };
const users: Page<User> = { items: [user], next: null };
const articles: Page<Article> = { items: [article], next: "2" };
const comment: Comment = {
	text: "Hi",
	author: user,
	replies: [{ text: "Hello", author: user, replies: [] }],
};
const blocks: Block[] = [
	{ type: "text", text: "a" },
	{ type: "image", url: "/a.png", size: 2 },
];
const summary: Omit<User, "createdAt" | "deletedAt"> & { posts: number } = {
	id: "1",
	name: "Ada",
	role: "member",
	email: "ada@example.com",
	posts: 2,
};
const changes: Partial<User> = { name: "Grace" };
const views: Record<string, number> = { monday: 1 };
class Price {
	currency = "EUR";
	#cents = 150;
	toJSON() {
		return { amount: this.#cents / 100, validFrom: new Date(0) };
	}
}
const isFound = (id: string) => id === "1";

// Handlers that run, unlike the ones of `router.ts`.
export const responses = {
	user: route.get("/user").handler(async () => user),
	account: route.get("/account").handler(() => account),
	users: route.get("/users").handler(() => users),
	articles: route.get("/articles").handler(() => articles),
	comment: route.get("/comment").handler(() => comment),
	blocks: route.get("/blocks").handler(() => blocks),
	summary: route.get("/summary").handler(() => summary),
	changes: route.get("/changes").handler(() => changes),
	price: route.get("/price").handler(() => ({ price: new Price() })),
	views: route.get("/views").handler(() => views),
	settings: route
		.get("/settings")
		.handler(() => settings.parse({ theme: "dark", limit: null })),
	spread: route
		.get("/spread")
		.handler(() => ({ ...user, isAdmin: user.role === "admin" })),
	mapped: route
		.get("/mapped")
		.handler(() =>
			users.items.map(({ id, ...rest }) => ({ key: id, ...rest })),
		),
	found: route
		.get("/found")
		.handler(() =>
			isFound("1") ? { found: true, user } : { found: false, reason: "gone" },
		),
	upsert: route
		.get("/upsert")
		.handler(({ respond }) =>
			respond({ saved: true }, { status: isFound("1") ? 200 : 201 }),
		),
	missing: route.get("/missing").handler(() => (isFound("2") ? user : null)),
};
