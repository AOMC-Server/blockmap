/** The wiki's HTTP API under /api/wiki: request schemas and response types. */
import * as z from "zod/mini";
import type { FeatureStyle, FeatureType } from "./features";
import type { PageLinkView } from "./pageLinks";
import type { Player } from "./players";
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

/** A directive's name is at most this long; unknown names answer 404. */
export const MAX_DIRECTIVE_NAME = 40;

export const directiveRequestSchema = z.object({
	name: z
		.string()
		.check(
			z.minLength(1),
			z.maxLength(MAX_DIRECTIVE_NAME),
			z.describe("The directive: `features`, `pages`, `map` or `count`"),
		),
	attributes: z
		._default(
			z.record(
				z.string().check(z.maxLength(MAX_DIRECTIVE_NAME)),
				z.string().check(z.maxLength(MAX_FILTER_LENGTH)),
			),
			{},
		)
		.check(
			z.describe(
				"The directive's attributes as strings, as written in the markup: `filter`, and for `features` `dimension`, `columns` and `sort`, for `pages` `sort` and `limit`, for `map` `dimension`",
			),
		),
});
export type DirectiveRequest = z.infer<typeof directiveRequestSchema>;

/** The columns of a `features` directive, which it shows in this order. */
export const DIRECTIVE_COLUMNS = [
	"name",
	"owner",
	"builders",
	"coordinates",
	"layer",
	"page",
	"summary",
] as const;
export type DirectiveColumn = (typeof DIRECTIVE_COLUMNS)[number];
/** Used when a `features` directive names no columns. */
export const DEFAULT_DIRECTIVE_COLUMNS: DirectiveColumn[] = [
	"name",
	"layer",
	"coordinates",
];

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

/** A feature that links to a page, as the viewer may see it (`GET /pages/{slug}/linked`). */
export type WikiLinkedFeature = {
	id: number;
	/** Its home layer; `alsoIn` are the others it is shown in. */
	layerId: number;
	alsoIn: number[];
	revisionId: number;
	type: FeatureType;
	name: string;
	popup: string;
	color: string | null;
	style: FeatureStyle | null;
	geometry: unknown;
	ownerId: number | null;
	builderIds: number[];
	owner: Player | null;
	builders: Player[];
	pageId: number | null;
	pageSection: string | null;
	/** The page with the summary of the section (or the page); null when there is no live page. */
	page: PageLinkView | null;
	authorId: string;
	updatedAt: number;
	/** Slug of the dimension of its home layer. */
	dimension: string;
	/** The section the link names, when it exists; else null (the whole page). */
	section: string | null;
};

/** A layer that links to a page, as the viewer may see it. */
export type WikiLinkedLayer = {
	id: number;
	dimension: string;
	name: string;
	color: string;
	visibility: "public" | "private";
	section: string | null;
};

/** A player that links to a page. */
export type WikiLinkedPlayer = Pick<Player, "id" | "uuid" | "name"> & {
	section: string | null;
};

/** What links to a page on the map, as the viewer may see it. */
export type WikiLinked = {
	features: WikiLinkedFeature[];
	layers: WikiLinkedLayer[];
	players: WikiLinkedPlayer[];
};

/** A feature row of the `features` directive. */
export type DirectiveFeature = {
	id: number;
	name: string;
	type: FeatureType;
	/** Slug of the dimension it is in. */
	dimension: string;
	/**
	 * The layer the feature is listed under: its home layer when the viewer may see it, else a
	 * layer it is shown in that they may see.
	 */
	layer: { id: number; name: string; color: string };
	owner: Player | null;
	builders: Player[];
	/**
	 * The centre of the feature in blocks: a pin's point, or the middle of the bounding box of a
	 * line's or an area's points, rounded.
	 */
	coordinates: [number, number];
	page: PageLinkView | null;
	/** Markdown: the summary of the page (its section, if linked), else the popup's first paragraph. */
	summary: string;
};

/** Data of a `features` directive. Only features the viewer may see; the sort is by `sort`, then id. */
export type FeaturesDirectiveData = {
	columns: DirectiveColumn[];
	sort: DirectiveColumn;
	/** At most `MAX_DIRECTIVE_ROWS`, the first of the sorted list. */
	rows: DirectiveFeature[];
	/** How many features match. */
	total: number;
	truncated: boolean;
};

/** Data of a `pages` directive: live pages that match the page filter. */
export type PagesDirectiveData = {
	pages: WikiPageListItem[];
	total: number;
	truncated: boolean;
};

/** Data of a `map` directive. `bounds` and `imageUrl`, `mapUrl` are null when no feature matches. */
export type MapDirectiveData = {
	/** Slug of the dimension the map is of. */
	dimension: string;
	/** The padded box around the matching features, in blocks. */
	bounds: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
	/** The matching features, the first `MAX_DIRECTIVE_ROWS` by id. */
	featureIds: number[];
	/** How many features match. */
	total: number;
	truncated: boolean;
	/** A picture of the matching features, framed by `bounds`: a `/api/preview.png` URL. */
	imageUrl: string | null;
	/** The map opened at `bounds` with the filter applied: a `/v2/` URL. */
	mapUrl: string | null;
};

/** Data of a `count` directive: how many features (or pages) match. */
export type CountDirectiveData = {
	of: "features" | "pages";
	count: number;
};
