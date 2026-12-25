export enum Visibility {
	Public = "public",
	Private = "private",
}

/** A person who writes posts. */
export interface User {
	id: string;
	/** The name shown next to posts. */
	name: string;
	/** @deprecated Use `name`. */
	nickname?: string;
	greet(): string;
}

/** A published or drafted post. */
export type Post = {
	id: string;
	title: string;
	visibility: Visibility;
	author: Pick<User, "id" | "name">;
	editor: User | null;
	publishedAt?: Date;
	location: [latitude: number, longitude: number];
	translations: Record<string, string>;
	metadata: unknown;
};

export type Page<TItem> = { items: TItem[]; nextCursor: string | null };

export type Comment = { text: string; sentAt: Date; replies: Comment[] };

export type Block =
	| { type: "text"; text: string }
	| { type: "image"; url: string; size?: 1 | 2 };

export type Draft = Pick<Post, "id"> & { blocks: Block[] };

export type Notification =
	| { type: "comment"; comment: Comment }
	| { type: "like"; user: User };
