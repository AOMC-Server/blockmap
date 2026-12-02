import type { PageLinkInput, PageLinkView } from "@blockmap/shared";
import {
	hasSection,
	isPlayerTitle,
	MAX_COMMENT,
	MAX_DIRECTIVES,
	MAX_PAGE_BODY,
	normalizeTitle,
	type PageLink,
	type ParsedBody,
	parseBody,
	propertyValues,
	sectionSummary,
	slugKey,
	slugOf,
	titleError,
} from "@blockmap/shared/wiki";
import type { WikiEvent } from "@blockmap/shared/wikiApi";
import type { PageFilterTerm } from "@blockmap/shared/wikiFilter";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./db/client";
import {
	pageCurrent,
	pageLinks,
	pageProperties,
	pageRedirects,
	pageRevisions,
	pages,
} from "./db/schema";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete" | "run" | "all">;

export type PageRevisionRow = typeof pageRevisions.$inferSelect;
export type PageCurrentRow = typeof pageCurrent.$inferSelect;

/** What a revision holds. */
export type PageContent = {
	title: string;
	body: string;
	comment: string;
	deleted?: boolean;
	/** Allows a `Player:` title: a player's own page. */
	player?: boolean;
	/** When the revision was made, for revisions imported from elsewhere; default: now. */
	createdAt?: number;
	/** Marks a revision as imported from this source, so it can be purged again. */
	importSource?: string;
};

type Issue = { path: string[]; message: string };

export type SaveResult =
	| {
			ok: true;
			pageId: number;
			revision: PageRevisionRow;
			slug: string;
			/** The slug the page had before, if this revision renamed it. */
			previousSlug: string | null;
	  }
	| { ok: false; status: 400; issues: Issue[] }
	| { ok: false; status: 409; reason: "title_taken"; slug: string };

type Prepared = {
	title: string;
	slug: string;
	key: string;
	parsed: ParsedBody;
};

/** Checks a revision's content and reads its body. Stores nothing. */
export function prepareContent(
	content: PageContent,
): { ok: true; prepared: Prepared } | { ok: false; issues: Issue[] } {
	const issues: Issue[] = [];
	const title = normalizeTitle(content.title);
	const problem = titleError(title, { player: content.player });
	if (problem) issues.push({ path: ["title"], message: problem });
	if (content.comment.length > MAX_COMMENT)
		issues.push({
			path: ["comment"],
			message: `The comment is longer than ${MAX_COMMENT} characters.`,
		});
	// A deletion keeps what the page said, whatever the limits are now.
	if (!content.deleted && content.body.length > MAX_PAGE_BODY)
		issues.push({
			path: ["body"],
			message: `The page is longer than ${MAX_PAGE_BODY} characters.`,
		});
	if (issues.length > 0) return { ok: false, issues };
	const parsed = parseBody(content.body);
	if (!content.deleted && parsed.directiveCount > MAX_DIRECTIVES)
		return {
			ok: false,
			issues: [
				{
					path: ["body"],
					message: `The page has ${parsed.directiveCount} directives; at most ${MAX_DIRECTIVES} are allowed.`,
				},
			],
		};
	const slug = slugOf(title);
	return { ok: true, prepared: { title, slug, key: slugKey(slug), parsed } };
}

/** The live page that has `key` as its slug, other than `exceptPageId`. */
function liveHolder(db: Tx, key: string, exceptPageId: number | null) {
	const row = db
		.select({ pageId: pageCurrent.pageId, slug: pageCurrent.slug })
		.from(pageCurrent)
		.where(and(eq(pageCurrent.slugKey, key), eq(pageCurrent.deleted, false)))
		.get();
	return row && row.pageId !== exceptPageId ? row : undefined;
}

type Before = { key: string; slug: string; deleted: boolean };

/**
 * Redirects follow from the sequence of a page's titles: a page that takes a slug (created,
 * renamed to it, restored) ends any redirect from it, and renaming a live page leaves one from
 * the old slug. Kept apart from the rest so rebuildPageIndex can replay it without reading bodies.
 */
function applyRedirects(
	db: Tx,
	pageId: number,
	before: Before | null,
	after: { key: string; deleted: boolean },
) {
	if (!after.deleted)
		db.delete(pageRedirects).where(eq(pageRedirects.slugKey, after.key)).run();
	if (before && !before.deleted && before.key !== after.key)
		db.insert(pageRedirects)
			.values({ slugKey: before.key, slug: before.slug, pageId })
			.onConflictDoUpdate({
				target: pageRedirects.slugKey,
				set: { slug: before.slug, pageId },
			})
			.run();
}

/**
 * The links of a page: those in its body and those in its property values (the page shows both as
 * links), each once.
 */
function linksOf(parsed: ParsedBody): PageLink[] {
	const seen = new Set<string>();
	const out: PageLink[] = [];
	const found = [
		...parsed.links,
		...Object.values(parsed.properties).flatMap((v) => parseBody(v).links),
	];
	for (const l of found) {
		const key = `${slugKey(l.slug)}#${l.section ?? ""}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(l);
	}
	return out;
}

/** Rewrites what is derived from a page's latest revision, except redirects. */
function writeCurrent(
	db: Tx,
	revision: PageRevisionRow,
	createdBy: string,
	prepared: Prepared,
) {
	const { parsed, slug, key } = prepared;
	const row = {
		pageId: revision.pageId,
		revisionId: revision.id,
		title: prepared.title,
		slug,
		slugKey: key,
		summary: parsed.summary,
		properties: parsed.properties,
		authorId: revision.authorId,
		updatedAt: revision.createdAt,
		deleted: revision.deleted,
	};
	db.insert(pageCurrent)
		.values({ ...row, createdBy })
		.onConflictDoUpdate({ target: pageCurrent.pageId, set: row })
		.run();

	const pageId = revision.pageId;
	db.delete(pageLinks).where(eq(pageLinks.fromPageId, pageId)).run();
	db.delete(pageProperties).where(eq(pageProperties.pageId, pageId)).run();
	db.run(sql`DELETE FROM page_search WHERE rowid = ${pageId}`);
	// Deleted pages are not found, link to nothing and have no properties to query.
	if (revision.deleted) return;

	const links = linksOf(parsed).map((l) => ({
		fromPageId: pageId,
		toSlugKey: slugKey(l.slug),
		toSlug: l.slug,
		toSection: l.section,
	}));
	if (links.length > 0) db.insert(pageLinks).values(links).run();

	const props = new Map<
		string,
		{ pageId: number; key: string; value: string; valueKey: string }
	>();
	for (const [key, value] of Object.entries(parsed.properties))
		for (const v of propertyValues(value)) {
			const valueKey = v.toLowerCase();
			props.set(`${key}\n${valueKey}`, { pageId, key, value: v, valueKey });
		}
	if (props.size > 0)
		db.insert(pageProperties)
			.values([...props.values()])
			.run();

	db.run(
		sql`INSERT INTO page_search(rowid, title, text) VALUES (${pageId}, ${prepared.title}, ${parsed.text})`,
	);
}

function write(
	db: Tx,
	pageId: number,
	authorId: string,
	content: PageContent,
	prepared: Prepared,
): SaveResult {
	const before = db
		.select()
		.from(pageCurrent)
		.where(eq(pageCurrent.pageId, pageId))
		.get();
	const revision = db
		.insert(pageRevisions)
		.values({
			pageId,
			authorId,
			...(content.createdAt === undefined
				? {}
				: { createdAt: content.createdAt }),
			importSource: content.importSource ?? null,
			deleted: content.deleted ?? false,
			title: prepared.title,
			body: content.body,
			comment: content.comment,
		})
		.returning()
		.get();
	// A revision dated before the page's latest (an imported one) goes into its history; the page
	// stays as it is.
	if (before && revision.createdAt < before.updatedAt)
		return {
			ok: true,
			pageId,
			revision,
			slug: before.slug,
			previousSlug: null,
		};
	applyRedirects(
		db,
		pageId,
		before
			? { key: before.slugKey, slug: before.slug, deleted: before.deleted }
			: null,
		{ key: prepared.key, deleted: revision.deleted },
	);
	writeCurrent(db, revision, before?.createdBy ?? authorId, prepared);
	return {
		ok: true,
		pageId,
		revision,
		slug: prepared.slug,
		previousSlug: before && before.slug !== prepared.slug ? before.slug : null,
	};
}

/**
 * Adds a revision to a page and rewrites what is derived from it, all in the caller's
 * transaction. Titles are stored normalized. Fails with 400 when the content breaks a limit or
 * the title is not allowed, and with 409 when a live revision would take the slug of another
 * live page; nothing is written then.
 */
export function insertPageRevision(
	db: Tx,
	pageId: number,
	authorId: string,
	content: PageContent,
): SaveResult {
	// A player's page keeps its title: it may be saved under it, not renamed into or out of it.
	const current = db
		.select({ title: pageCurrent.title })
		.from(pageCurrent)
		.where(eq(pageCurrent.pageId, pageId))
		.get();
	const keepsTitle =
		current !== undefined &&
		normalizeTitle(content.title) === current.title &&
		isPlayerTitle(current.title);
	const checked = prepareContent({
		...content,
		player: content.player || keepsTitle,
	});
	if (!checked.ok) return { ok: false, status: 400, issues: checked.issues };
	const { prepared } = checked;
	if (!content.deleted) {
		const holder = liveHolder(db, prepared.key, pageId);
		if (holder)
			return {
				ok: false,
				status: 409,
				reason: "title_taken",
				slug: holder.slug,
			};
	}
	return write(db, pageId, authorId, content, prepared);
}

/** Makes a page with its first revision. */
export function createPage(
	db: Tx,
	authorId: string,
	content: Omit<PageContent, "deleted">,
): SaveResult {
	const checked = prepareContent(content);
	if (!checked.ok) return { ok: false, status: 400, issues: checked.issues };
	const { prepared } = checked;
	const holder = liveHolder(db, prepared.key, null);
	if (holder)
		return { ok: false, status: 409, reason: "title_taken", slug: holder.slug };
	const page = db.insert(pages).values({}).returning().get();
	return write(db, page.id, authorId, content, prepared);
}

/**
 * Makes every table derived from page_revisions again, from page_revisions alone: the current
 * state of each page, links, properties, redirects and the full-text index.
 */
export function rebuildPageIndex(db: Db) {
	db.transaction((tx) => {
		tx.delete(pageLinks).run();
		tx.delete(pageProperties).run();
		tx.delete(pageRedirects).run();
		tx.delete(pageCurrent).run();
		tx.run(sql`DELETE FROM page_search`);

		// Redirects depend on the order of the titles only, so bodies are read just for the latest revisions.
		const history = tx
			.select({
				id: pageRevisions.id,
				pageId: pageRevisions.pageId,
				authorId: pageRevisions.authorId,
				deleted: pageRevisions.deleted,
				title: pageRevisions.title,
			})
			.from(pageRevisions)
			// In the order they were made: imported revisions can be older than ones made here.
			.orderBy(asc(pageRevisions.createdAt), asc(pageRevisions.id))
			.all();
		const state = new Map<
			number,
			{ before: Before; createdBy: string; lastId: number }
		>();
		for (const r of history) {
			const slug = slugOf(normalizeTitle(r.title));
			const key = slugKey(slug);
			const known = state.get(r.pageId);
			applyRedirects(tx, r.pageId, known?.before ?? null, {
				key,
				deleted: r.deleted,
			});
			state.set(r.pageId, {
				before: { key, slug, deleted: r.deleted },
				createdBy: known?.createdBy ?? r.authorId,
				lastId: r.id,
			});
		}
		for (const s of state.values()) {
			const revision = tx
				.select()
				.from(pageRevisions)
				.where(eq(pageRevisions.id, s.lastId))
				.get() as PageRevisionRow;
			const parsed = parseBody(revision.body);
			const slug = slugOf(normalizeTitle(revision.title));
			writeCurrent(tx, revision, s.createdBy, {
				title: normalizeTitle(revision.title),
				slug,
				key: slugKey(slug),
				parsed,
			});
		}
	});
}

/** The live page's `WikiEvent` for a saved revision. */
export function pageEvent(
	result: Extract<SaveResult, { ok: true }>,
): WikiEvent {
	return {
		kind: "page",
		pageId: result.pageId,
		slug: result.slug,
		previousSlug: result.previousSlug,
		deleted: result.revision.deleted,
		revisionId: result.revision.id,
	};
}

/** The newest change, as the first event of the `wiki` topic. */
export function wikiSnapshot(db: Pick<Db, "select">): WikiEvent {
	const last = db
		.select({
			id: pageRevisions.id,
			pageId: pageRevisions.pageId,
			deleted: pageRevisions.deleted,
			slug: pageCurrent.slug,
		})
		.from(pageRevisions)
		.innerJoin(pageCurrent, eq(pageCurrent.pageId, pageRevisions.pageId))
		.orderBy(desc(pageRevisions.id))
		.limit(1)
		.get();
	return last
		? {
				kind: "page",
				pageId: last.pageId,
				slug: last.slug,
				previousSlug: null,
				deleted: last.deleted,
				revisionId: last.id,
			}
		: {
				kind: "none",
				pageId: null,
				slug: null,
				previousSlug: null,
				deleted: false,
				revisionId: null,
			};
}

/**
 * Finds a page by slug (any spelling that has the same key): the live page with it, else the page
 * that was renamed away from it (`redirectedFrom` is the old slug), else the latest deleted page
 * that had it. With `prefer: "deleted"` a deleted page is looked for first, to restore it even
 * when the slug has been taken since.
 */
export function findPageBySlug(
	db: Pick<Db, "select">,
	slug: string,
	prefer: "live" | "deleted" = "live",
): { row: PageCurrentRow; redirectedFrom: string | null } | null {
	const key = slugKey(slugOf(slug));
	const deletedPage = () =>
		db
			.select()
			.from(pageCurrent)
			.where(and(eq(pageCurrent.slugKey, key), eq(pageCurrent.deleted, true)))
			.orderBy(desc(pageCurrent.updatedAt), desc(pageCurrent.pageId))
			.get();
	const redirected = () =>
		db
			.select({ page: pageCurrent, from: pageRedirects.slug })
			.from(pageRedirects)
			.innerJoin(pageCurrent, eq(pageCurrent.pageId, pageRedirects.pageId))
			.where(eq(pageRedirects.slugKey, key))
			.get();
	if (prefer === "deleted") {
		const gone = deletedPage();
		if (gone) return { row: gone, redirectedFrom: null };
		const redirect = redirected();
		if (redirect?.page.deleted)
			return { row: redirect.page, redirectedFrom: redirect.from };
	}
	const live = db
		.select()
		.from(pageCurrent)
		.where(and(eq(pageCurrent.slugKey, key), eq(pageCurrent.deleted, false)))
		.get();
	if (live) return { row: live, redirectedFrom: null };
	const redirect = redirected();
	if (redirect) return { row: redirect.page, redirectedFrom: redirect.from };
	const gone = deletedPage();
	return gone ? { row: gone, redirectedFrom: null } : null;
}

/** An FTS5 query for the words of a text: all must match, the last as a prefix (a phrase must match as written). */
function ftsQuery(text: string, phrase: boolean): string | null {
	const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;
	const words = (phrase ? [text.trim()] : text.split(/\s+/)).filter((w) =>
		/[\p{L}\p{N}]/u.test(w),
	);
	if (words.length === 0) return null;
	return words
		.map((w, i) => (phrase || i < words.length - 1 ? quote(w) : `${quote(w)}*`))
		.join(" ");
}

/** The order of a list without a text: by title, or the latest change first. */
export type PageSort = "title" | "updated";

export type PageMatch = {
	/** Words and phrases of the text and the filter, which must match the page text. */
	q: string;
	filter: PageFilterTerm[];
	/** Replaces the ranking of a text search. */
	sort?: PageSort;
};

export type PageSearch = PageMatch & {
	limit: number;
	offset: number;
};

export type PageListRow = {
	id: number;
	slug: string;
	title: string;
	summary: string;
	properties: Record<string, string>;
	updatedAt: number;
};

/**
 * The FROM, WHERE and ORDER of a page search, or null when nothing can match (a word that
 * has no letters or digits, say). Shared by the list endpoint and the directives, so a filter
 * means the same in both.
 */
function pageQuery(match: PageMatch) {
	const { q, filter, sort } = match;
	const positive: string[] = [];
	const where = [sql`pc.deleted = 0`];
	let empty = false;

	const text = q.trim();
	if (text !== "") {
		const expr = ftsQuery(text, false);
		if (expr === null) empty = true;
		else positive.push(expr);
	}
	for (const term of filter) {
		const neg = term.neg;
		if (term.field === null) {
			const expr = ftsQuery(term.values[0] as string, true);
			if (expr === null) {
				if (!neg) empty = true;
			} else if (neg)
				where.push(
					sql`pc.page_id NOT IN (SELECT rowid FROM page_search WHERE page_search MATCH ${expr})`,
				);
			else positive.push(expr);
			continue;
		}
		const values = term.values.map((v) => v.toLowerCase());
		const list = sql.join(
			values.map((v) => sql`${v}`),
			sql`, `,
		);
		const exists =
			term.field === "has"
				? sql`EXISTS (SELECT 1 FROM page_properties pp WHERE pp.page_id = pc.page_id AND pp.key IN (${list}))`
				: sql`EXISTS (SELECT 1 FROM page_properties pp WHERE pp.page_id = pc.page_id AND pp.key = ${term.field} AND pp.value_key IN (${list}))`;
		where.push(neg ? sql`NOT ${exists}` : exists);
	}
	if (empty) return null;

	const ranked = positive.length > 0 && sort === undefined;
	if (positive.length > 0)
		where.push(sql`page_search MATCH ${positive.join(" ")}`);
	const qKey = slugKey(slugOf(text));
	const order = ranked
		? sql`CASE WHEN pc.slug_key = ${qKey} THEN 0 WHEN instr(pc.slug_key, ${qKey}) = 1 THEN 1 WHEN instr(pc.slug_key, ${qKey}) > 0 THEN 2 ELSE 3 END, bm25(page_search, 10.0, 1.0), pc.slug_key`
		: sort === "updated"
			? sql`pc.updated_at DESC, pc.slug_key`
			: sql`pc.slug_key`;
	const from =
		positive.length > 0
			? sql`page_search JOIN page_current pc ON pc.page_id = page_search.rowid`
			: sql`page_current pc`;
	return { from, where: sql.join(where, sql` AND `), order };
}

/**
 * Live pages that match a text and a page filter. With a text: an exact title first, then titles
 * that start with it, then titles that contain it, then by relevance (the title counts for more
 * than the body). Without: by title, or by `sort`.
 */
export function searchPages(db: Pick<Db, "all">, search: PageSearch) {
	const { limit, offset } = search;
	const query = pageQuery(search);
	if (!query) return { rows: [] as PageListRow[], more: false };
	const rows = db.all<Omit<PageListRow, "properties"> & { properties: string }>(
		sql`SELECT pc.page_id AS id, pc.slug AS slug, pc.title AS title, pc.summary AS summary, pc.properties AS properties, pc.updated_at AS updatedAt
			FROM ${query.from} WHERE ${query.where} ORDER BY ${query.order} LIMIT ${limit + 1} OFFSET ${offset}`,
	);
	return {
		rows: rows.slice(0, limit).map((r) => ({
			...r,
			properties: JSON.parse(r.properties) as Record<string, string>,
		})),
		more: rows.length > limit,
	};
}

/** How many live pages `searchPages` finds for the same search, ignoring its limit and offset. */
export function countPages(db: Pick<Db, "all">, match: PageMatch): number {
	const query = pageQuery(match);
	if (!query) return 0;
	const [row] = db.all<{ n: number }>(
		sql`SELECT count(*) AS n FROM ${query.from} WHERE ${query.where}`,
	);
	return row?.n ?? 0;
}

/** Where a feature, layer or player links: a page by id, and a section of it (null: the whole page). */
export type StoredLink = { pageId: number | null; pageSection: string | null };

/**
 * The stored link for a page link as given (null for none), or the slug when no live page has it.
 * An old name of a renamed page leads to that page.
 */
export function storedLinkOf(
	db: Pick<Db, "select">,
	page: PageLinkInput | null | undefined,
): StoredLink | { unknownPage: string } {
	if (!page) return { pageId: null, pageSection: null };
	const found = findPageBySlug(db, page.slug);
	if (!found || found.row.deleted) return { unknownPage: page.slug };
	return { pageId: found.row.pageId, pageSection: page.section || null };
}

export const missingPageIssue = (slug: string) => ({
	path: ["page", "slug"],
	message: `There is no page “${slug}”.`,
});

/** Section summaries by revision and anchor (null: no such heading). A revision never changes, so these stay valid. */
const sectionSummaries = new Map<string, string | null>();
const SECTION_CACHE_MAX = 10_000;
const sectionKey = (revisionId: number, anchor: string) =>
	JSON.stringify([revisionId, anchor]);

/**
 * How links to pages are shown: a function from a stored link to the page it names, with the
 * summary of the section it names (or of the page when there is no section, or the section is
 * gone). A deleted page is still shown, as a link that says so: its title and slug as they were,
 * and no summary. Every page is read once, so a list of features, layers or players costs the same
 * few queries however long it is. Null only when the page does not exist at all.
 */
export function pageLinksOf(
	db: Pick<Db, "select">,
	links: Iterable<StoredLink>,
): (link: StoredLink) => PageLinkView | null {
	const list = [...links];
	const ids = [
		...new Set(list.flatMap((l) => (l.pageId === null ? [] : [l.pageId]))),
	];
	const pages = new Map<number, PageCurrentRow>();
	if (ids.length > 0)
		for (const row of db
			.select()
			.from(pageCurrent)
			.where(inArray(pageCurrent.pageId, ids))
			.all())
			pages.set(row.pageId, row);

	if (sectionSummaries.size > SECTION_CACHE_MAX) sectionSummaries.clear();
	const known = new Map<string, string | null>();
	const missing = new Map<number, Set<string>>();
	for (const l of list) {
		const row = l.pageId === null ? undefined : pages.get(l.pageId);
		if (!row || row.deleted || !l.pageSection) continue;
		const key = sectionKey(row.revisionId, l.pageSection);
		if (known.has(key)) continue;
		const cached = sectionSummaries.get(key);
		if (cached !== undefined) {
			known.set(key, cached);
			continue;
		}
		const anchors = missing.get(row.revisionId) ?? new Set<string>();
		anchors.add(l.pageSection);
		missing.set(row.revisionId, anchors);
	}
	if (missing.size > 0)
		for (const rev of db
			.select({ id: pageRevisions.id, body: pageRevisions.body })
			.from(pageRevisions)
			.where(inArray(pageRevisions.id, [...missing.keys()]))
			.all()) {
			const parsed = parseBody(rev.body);
			for (const anchor of missing.get(rev.id) ?? []) {
				const key = sectionKey(rev.id, anchor);
				const summary = hasSection(parsed, anchor)
					? sectionSummary(rev.body, anchor)
					: null;
				sectionSummaries.set(key, summary);
				known.set(key, summary);
			}
		}

	return (link) => {
		const row = link.pageId === null ? undefined : pages.get(link.pageId);
		if (!row) return null;
		if (row.deleted)
			return {
				id: row.pageId,
				slug: row.slug,
				title: row.title,
				section: null,
				summary: "",
				deleted: true,
			};
		let section = link.pageSection || null;
		let summary = row.summary;
		if (section !== null) {
			const found = known.get(sectionKey(row.revisionId, section));
			if (found == null) section = null;
			else summary = found;
		}
		return {
			id: row.pageId,
			slug: row.slug,
			title: row.title,
			section,
			summary,
			deleted: false,
		};
	};
}

/** The slugs of the live pages among `ids`. */
export function liveSlugs(
	db: Pick<Db, "select">,
	ids: Iterable<number | null>,
): Map<number, string> {
	const list = [...new Set(ids)].filter((id): id is number => id !== null);
	if (list.length === 0) return new Map();
	return new Map(
		db
			.select({ id: pageCurrent.pageId, slug: pageCurrent.slug })
			.from(pageCurrent)
			.where(
				and(inArray(pageCurrent.pageId, list), eq(pageCurrent.deleted, false)),
			)
			.all()
			.map((r) => [r.id, r.slug]),
	);
}

export type PurgeReport = {
	revisions: number;
	pagesDeleted: number;
	pagesKept: number;
	/** The pages kept, with the title of their first imported revision. */
	kept: { pageId: number; title: string }[];
	users: number;
};

/**
 * Removes every revision imported from `source` (an `import_source` value). Pages left without
 * revisions are deleted, with the links to them from layers, features, players and the front page;
 * pages that have revisions made here keep those, and their index is made again. Placeholder
 * users named `<source>:<name>` that nothing refers to any more are deleted too.
 */
export function purgeImport(db: Db, source: string): PurgeReport {
	return db.transaction((tx) => {
		const touched = tx
			.selectDistinct({ pageId: pageRevisions.pageId })
			.from(pageRevisions)
			.where(eq(pageRevisions.importSource, source))
			.all()
			.map((r) => r.pageId);
		const report: PurgeReport = {
			revisions: 0,
			pagesDeleted: 0,
			pagesKept: 0,
			kept: [],
			users: 0,
		};
		if (touched.length === 0) return report;
		const firstTitles = new Map(
			tx
				.all<{ pageId: number; title: string }>(sql`
					SELECT page_id AS pageId, title FROM page_revisions r
					WHERE import_source = ${source} AND NOT EXISTS (
						SELECT 1 FROM page_revisions o WHERE o.page_id = r.page_id AND o.import_source = ${source}
							AND (o.created_at, o.id) < (r.created_at, r.id))`)
				.map((r) => [r.pageId, r.title]),
		);

		report.revisions = tx
			.delete(pageRevisions)
			.where(eq(pageRevisions.importSource, source))
			.returning({ id: pageRevisions.id })
			.all().length;

		const gone: number[] = [];
		for (const pageId of touched) {
			const left = tx
				.select({ id: pageRevisions.id })
				.from(pageRevisions)
				.where(eq(pageRevisions.pageId, pageId))
				.limit(1)
				.get();
			if (left) {
				report.pagesKept++;
				report.kept.push({ pageId, title: firstTitles.get(pageId) ?? "" });
			} else gone.push(pageId);
		}
		for (const pageId of gone) {
			for (const table of ["layers", "feature_revisions", "players"])
				tx.run(
					sql.raw(
						`UPDATE ${table} SET page_id = NULL WHERE page_id = ${pageId}`,
					),
				);
			tx.run(
				sql`UPDATE map_info SET home_page_id = NULL WHERE home_page_id = ${pageId}`,
			);
			tx.run(sql`DELETE FROM page_search WHERE rowid = ${pageId}`);
			tx.delete(pages).where(eq(pages.id, pageId)).run();
		}
		report.pagesDeleted = gone.length;
		if (report.pagesKept > 0) rebuildPageIndex(tx as unknown as Db);

		const prefix = `${source}:`;
		const orphans = tx.all<{ id: string }>(sql`
			SELECT u.id FROM users u
			WHERE substr(u.id, 1, ${prefix.length}) = ${prefix}
				AND NOT EXISTS (SELECT 1 FROM page_revisions r WHERE r.author_id = u.id)
				AND NOT EXISTS (SELECT 1 FROM page_current c WHERE c.author_id = u.id OR c.created_by = u.id)`);
		for (const { id } of orphans)
			try {
				tx.run(sql`DELETE FROM users WHERE id = ${id}`);
				report.users++;
			} catch {
				// still referenced somewhere (a foreign key): keep it
			}
		return report;
	});
}
