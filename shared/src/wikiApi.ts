/** The wiki's HTTP API under /api/wiki: request schemas and response types. */
import * as z from "zod/mini";
import { MAX_FILTER_LENGTH } from "./schemas";
import { MAX_COMMENT, MAX_PAGE_BODY, MAX_TITLE } from "./wiki/limits";

export const MAX_RESOLVE_SLUGS = 500;
export const DEFAULT_WIKI_LIMIT = 50;
export const MAX_WIKI_LIMIT = 200;

const limit = (def = DEFAULT_WIKI_LIMIT, max = MAX_WIKI_LIMIT) =>
	z
		._default(
			z.pipe(z.coerce.number(), z.int().check(z.minimum(1), z.maximum(max))),
			def,
		)
		.check(z.describe(`Entries per page, at most ${max}, default ${def}`));

const before = z.optional(
	z
		.pipe(z.coerce.number(), z.int().check(z.positive()))
		.check(
			z.describe(
				"Only entries older than this revision id; pass `nextBefore` from the previous page",
			),
		),
);

const comment = z
	.string()
	.check(
		z.maxLength(MAX_COMMENT),
		z.describe(`The edit summary, at most ${MAX_COMMENT} characters`),
	);

const title = z
	.string()
	.check(
		z.minLength(1),
		z.maxLength(MAX_TITLE),
		z.describe(
			"The page title. Spaces and underscores are the same, the first letter is made uppercase; it can't contain `[ ] | # /` or control characters, and can't start with `Special:`",
		),
	);

const body = z
	.string()
	.check(
		z.maxLength(MAX_PAGE_BODY),
		z.describe(
			`Markdown, with an optional front matter block of properties; at most ${MAX_PAGE_BODY} characters`,
		),
	);

export const wikiPagesQuerySchema = z.object({
	q: z.optional(
		z
			.string()
			.check(
				z.maxLength(200),
				z.describe(
					"Full-text search of titles and text (every word must match; the last may be a prefix). Matches of the title come first, an exact title before all",
				),
			),
	),
	filter: z.optional(
		z
			.string()
			.check(
				z.maxLength(MAX_FILTER_LENGTH),
				z.describe(
					'Page filter: `key:value` (property, `a,b` = any), `has:key`, bare words or "phrases" (full text), `-` in front to negate',
				),
			),
	),
	limit: limit(),
	cursor: z.optional(
		z
			.string()
			.check(
				z.regex(/^\d{1,9}$/),
				z.describe("`next` of the previous page (opaque)"),
			),
	),
});

export const wikiListQuerySchema = z.object({
	limit: limit(),
	cursor: wikiPagesQuerySchema.shape.cursor,
});

export const wikiHistoryQuerySchema = z.object({
	limit: limit(50, 100),
	before,
});

export const wikiRecentQuerySchema = wikiHistoryQuerySchema;

export const createWikiPageSchema = z.object({
	title,
	body,
	comment: z._default(comment, ""),
});
export type CreateWikiPage = z.infer<typeof createWikiPageSchema>;

export const saveWikiPageSchema = z.object({
	baseRevisionId: z
		.int()
		.check(
			z.positive(),
			z.describe(
				"The `revisionId` of the page you started from; if the page has a newer revision the save is refused with 409 and the current page",
			),
		),
	title,
	body,
	comment: z._default(comment, ""),
});
export type SaveWikiPage = z.infer<typeof saveWikiPageSchema>;

export const wikiCommentSchema = z.object({
	comment: z._default(comment, ""),
});

export const resolveWikiSlugsSchema = z.object({
	slugs: z
		.array(z.string().check(z.maxLength(400)))
		.check(
			z.maxLength(MAX_RESOLVE_SLUGS),
			z.describe(`Slugs (or titles) to look up, at most ${MAX_RESOLVE_SLUGS}`),
		),
});

export const setWikiHomeSchema = z.object({
	slug: z
		.nullable(z.string().check(z.minLength(1), z.maxLength(400)))
		.check(
			z.describe("Slug of the page to show at `/wiki`; `null` to clear it"),
		),
});

export type WikiUser = {
	id: string;
	username: string;
	avatarUrl: string | null;
};

export type WikiProperties = Record<string, string>;

/** A page in a list. */
export type WikiPageListItem = {
	id: number;
	slug: string;
	title: string;
	/** Markdown source of the first paragraph. */
	summary: string;
	properties: WikiProperties;
	/** Unix ms of the latest revision. */
	updatedAt: number;
};

export type WikiPage = WikiPageListItem & {
	/** The latest revision; send it as `baseRevisionId` when saving. */
	revisionId: number;
	body: string;
	deleted: boolean;
	/** Id of the user who made the first revision. */
	createdBy: string;
	/** Who made the latest revision. */
	author: WikiUser;
	/** Whether the viewer may save changes (false in maintenance, for a deleted page, or when not logged in). */
	canEdit: boolean;
	/** Whether the viewer may delete (live page) or restore (deleted page) it. */
	canDelete: boolean;
	/** Set when the requested slug was an old name of this page. */
	redirectedFrom?: string;
};

export type WikiPageList = { pages: WikiPageListItem[]; next: string | null };

/** A revision as listed (history, recent changes). */
export type WikiRevisionInfo = {
	id: number;
	pageId: number;
	/** The title (and its slug) as of this revision. */
	title: string;
	slug: string;
	comment: string;
	deleted: boolean;
	createdAt: number;
	author: WikiUser;
	/** Length of the body in characters. */
	size: number;
	/** `size` less the previous revision's (the whole size for the first). */
	sizeDelta: number;
};

export type WikiRevision = WikiRevisionInfo & {
	body: string;
	/** The page's revision before and after this one, or null. */
	previousId: number | null;
	nextId: number | null;
};

export type WikiHistory = {
	pageId: number;
	revisions: WikiRevisionInfo[];
	nextBefore: number | null;
};

export type WikiChange = WikiRevisionInfo & {
	/** Where the page is now, for linking. */
	currentSlug: string;
	/** This revision made the page. */
	created: boolean;
};

export type WikiRecent = { changes: WikiChange[]; nextBefore: number | null };

export type WikiMissingPage = {
	/** The slug as it was written in a link. */
	slug: string;
	/** How many live pages link to it. */
	count: number;
};

export type WikiMissing = { missing: WikiMissingPage[]; next: string | null };

export type WikiTags = { tags: { tag: string; count: number }[] };

export type WikiResolved = {
	/** As sent. */
	slug: string;
	/** A live page has this slug (or the slug is its old name and it is live). */
	exists: boolean;
	/** The page's current slug, when the slug was an old name of it. */
	target?: string;
	/** The page it names was deleted. */
	deleted?: boolean;
};

export type WikiResolve = { pages: WikiResolved[] };

export type WikiHome = { slug: string | null; pageId: number | null };

/** 409 when the title is taken (`reason: "title_taken"`, with `slug` of the page that has it) or the page changed (`reason: "changed"`, with `current`; also `reason: "deleted"` for a save to a deleted page). */
export type WikiConflict =
	| { error: string; reason: "title_taken"; slug: string }
	| { error: string; reason: "changed" | "deleted"; current: WikiPage };

/** What the `wiki` event topic carries. */
export type WikiEvent = {
	/** `page`: a page was created, saved, renamed, deleted or restored; `home`: the front page was set; `none`: nothing has happened yet (only in a snapshot). */
	kind: "page" | "home" | "none";
	pageId: number | null;
	/** The page's slug now (for `home`, of the new front page; null if cleared). */
	slug: string | null;
	/** The slug before a rename, otherwise null. */
	previousSlug: string | null;
	deleted: boolean;
	/** The revision that made the change (null for `home` and `none`). */
	revisionId: number | null;
};
