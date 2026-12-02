import {
	fileNameProblem,
	MAX_WIKI_IMAGE_BYTES,
	MINUTE,
	normalizeFileName,
	wikiImageType,
} from "@blockmap/shared";
import { normalizeTitle, slugKey, slugOf } from "@blockmap/shared/wiki";
import {
	createWikiPageSchema,
	directiveRequestSchema,
	resolveWikiSlugsSchema,
	saveWikiPageSchema,
	setWikiHomeSchema,
	type WikiChange,
	type WikiHistory,
	type WikiPage,
	type WikiPageListItem,
	type WikiResolved,
	type WikiRevision,
	type WikiRevisionInfo,
	wikiCommentSchema,
	wikiHistoryQuerySchema,
	wikiListQuerySchema,
	wikiPagesQuerySchema,
	wikiRecentQuerySchema,
} from "@blockmap/shared/wikiApi";
import { parsePageFilter } from "@blockmap/shared/wikiFilter";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { announcePage, announceWiki } from "../announce";
import { requireUser, userOf } from "../auth/session";
import type { Db } from "../db/client";
import {
	mapInfo,
	pageCurrent,
	pageLinks,
	pageRedirects,
	pageRevisions,
	users,
} from "../db/schema";
import {
	countDirective,
	type DirectiveAttributes,
	type DirectiveResult,
	featuresDirective,
	mapDirective,
	pagesDirective,
	visibleLayerIdsOf,
} from "../directives";
import { urlOf, wikiFiles, wikiFolder } from "../files/library";
import { doc } from "../openapi";
import { type Viewer as LinkViewer, linkedSubjects } from "../pageLinks";
import {
	createPage,
	findPageBySlug,
	insertPageRevision,
	type PageCurrentRow,
	pageEvent,
	type SaveResult,
	searchPages,
} from "../pages";
import { canEdit, canManage, canModerate } from "../permissions";
import { clientKey } from "../ratelimit";
import type { AppEnv, User } from "../types";
import { validate } from "../validate";
import { storeUpload } from "./files";
import { parseId } from "./util";

/** The answer when a client asks for wiki lookups faster than the limit allows. */
const TOO_MANY_LOOKUPS = "too many wiki lookups, slow down";
const DIRECTIVES = ["features", "pages", "map", "count"] as const;

type Viewer = {
	user: User | null;
	role: AppEnv["Variables"]["role"];
	readOnly: boolean;
};

const viewerOf = (c: { var: Viewer }): Viewer => ({
	user: c.var.user,
	role: c.var.role,
	readOnly: c.var.readOnly,
});

const listItem = (r: PageCurrentRow): WikiPageListItem => ({
	id: r.pageId,
	slug: r.slug,
	title: r.title,
	summary: r.summary,
	properties: r.properties,
	updatedAt: r.updatedAt,
});

/** Deleting and restoring: moderators, and an editor for the pages they started. */
const mayRemove = (v: Viewer, row: Pick<PageCurrentRow, "createdBy">) =>
	v.user !== null &&
	!v.readOnly &&
	(canModerate(v.role) || (canEdit(v.role) && v.user.id === row.createdBy));

function pageView(
	db: Pick<Db, "select">,
	v: Viewer,
	row: PageCurrentRow,
	redirectedFrom: string | null = null,
): WikiPage {
	const rev = db
		.select({
			body: pageRevisions.body,
			id: users.id,
			username: users.username,
			avatarUrl: users.avatarUrl,
		})
		.from(pageRevisions)
		.innerJoin(users, eq(users.id, pageRevisions.authorId))
		.where(eq(pageRevisions.id, row.revisionId))
		.get();
	return {
		...listItem(row),
		revisionId: row.revisionId,
		body: rev?.body ?? "",
		deleted: row.deleted,
		createdBy: row.createdBy,
		author: {
			id: rev?.id ?? row.authorId,
			username: rev?.username ?? "",
			avatarUrl: rev?.avatarUrl ?? null,
		},
		canEdit: v.user !== null && canEdit(v.role) && !v.readOnly && !row.deleted,
		canDelete: mayRemove(v, row),
		...(redirectedFrom === null ? {} : { redirectedFrom }),
	};
}

const currentOf = (db: Pick<Db, "select">, pageId: number) =>
	db
		.select()
		.from(pageCurrent)
		.where(eq(pageCurrent.pageId, pageId))
		.get() as PageCurrentRow;

/** The answer for a failed save. */
function failed(out: Exclude<SaveResult, { ok: true }>) {
	if (out.status === 400)
		return {
			status: 400 as const,
			body: { error: "invalid request", issues: out.issues },
		};
	return {
		status: 409 as const,
		body: {
			error: "A page with this title already exists.",
			reason: out.reason,
			slug: out.slug,
		},
	};
}

type RevisionRow = {
	id: number;
	pageId: number;
	title: string;
	comment: string;
	deleted: number;
	createdAt: number;
	authorId: string;
	username: string;
	avatarUrl: string | null;
	size: number;
	/** null for the page's first revision. */
	prevSize: number | null;
	currentSlug: string;
};

/** Revisions newest first, with their size and the size of the one before. */
function listRevisions(
	db: Pick<Db, "all">,
	where: { pageId?: number; before?: number; id?: number },
	limit: number,
): RevisionRow[] {
	const conditions = [sql`1 = 1`];
	if (where.pageId !== undefined)
		conditions.push(sql`r.page_id = ${where.pageId}`);
	// Newest by time, not by id: imported revisions are added later than they were made.
	if (where.before !== undefined)
		conditions.push(
			sql`(r.created_at, r.id) < (SELECT b.created_at, b.id FROM page_revisions b WHERE b.id = ${where.before})`,
		);
	if (where.id !== undefined) conditions.push(sql`r.id = ${where.id}`);
	return db.all<RevisionRow>(sql`
		SELECT r.id AS id, r.page_id AS pageId, r.title AS title, r.comment AS comment,
			r.deleted AS deleted, r.created_at AS createdAt, r.author_id AS authorId,
			u.username AS username, u.avatar_url AS avatarUrl, length(r.body) AS size,
			(SELECT length(p.body) FROM page_revisions p WHERE p.page_id = r.page_id AND (p.created_at, p.id) < (r.created_at, r.id) ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS prevSize,
			pc.slug AS currentSlug
		FROM page_revisions r
			JOIN users u ON u.id = r.author_id
			JOIN page_current pc ON pc.page_id = r.page_id
		WHERE ${sql.join(conditions, sql` AND `)}
		ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit}`);
}

const revisionInfo = (r: RevisionRow): WikiRevisionInfo => ({
	id: r.id,
	pageId: r.pageId,
	title: r.title,
	slug: slugOf(r.title),
	comment: r.comment,
	deleted: Boolean(r.deleted),
	createdAt: r.createdAt,
	author: { id: r.authorId, username: r.username, avatarUrl: r.avatarUrl },
	size: r.size,
	sizeDelta: r.size - (r.prevSize ?? 0),
});

const nextCursor = (more: boolean, offset: number, limit: number) =>
	more ? String(offset + limit) : null;

/**
 * The data of a directive, computed now. The name is one of DIRECTIVES.
 */
function directiveData(
	db: Db,
	maxZoom: number,
	viewer: LinkViewer,
	name: (typeof DIRECTIVES)[number],
	attributes: DirectiveAttributes,
): DirectiveResult<unknown> {
	switch (name) {
		case "features":
			return featuresDirective(db, viewer, attributes);
		case "pages":
			return pagesDirective(db, attributes);
		case "map":
			return mapDirective(db, viewer, maxZoom, attributes);
		case "count":
			return countDirective(db, viewer, attributes);
	}
}

/**
 * What a directive's data is cached under. It depends on the changes announced so far (so a cached
 * answer is dropped as soon as the map changes), on what the viewer may see (their role and the
 * layers), on the request with its attributes (trimmed, in key order), and on the minute: a filter
 * can look at "now" (`edited:`), and a change that is not announced (a player's new name) is then
 * seen within a minute.
 */
function directiveKey(
	changes: number,
	role: AppEnv["Variables"]["role"],
	layerIds: number[],
	name: string,
	attributes: DirectiveAttributes,
): string {
	const attrs = Object.keys(attributes)
		.sort()
		.map((k) => [k, (attributes[k] ?? "").trim()]);
	return JSON.stringify([
		changes,
		Math.floor(Date.now() / MINUTE),
		role,
		layerIds,
		name,
		attrs,
	]);
}

export const wikiRoutes = new Hono<AppEnv>()
	.get(
		"/images",
		doc({
			tag: "Wiki",
			summary: "The wiki's pictures",
			description:
				"Logged-in users. The pictures in the file library's `Wiki` folder (and the folders in it), newest first, at most 300: `name`, `url` (anyone can load it), `bytes`, `createdAt`, who uploaded it. `q` keeps those whose name has it.",
			query: { q: "Part of the name (optional)" },
			login: true,
		}),
		requireUser,
		(c) => {
			const q = (c.req.query("q") ?? "").trim().toLowerCase();
			const images = wikiFiles(c.var.db)
				.filter(
					({ entry }) =>
						wikiImageType(entry.name) !== null &&
						(q === "" || entry.name.toLowerCase().includes(q)),
				)
				.slice(0, 300)
				.map(({ entry, chain }) => ({
					id: entry.id,
					name: entry.name,
					url: urlOf(chain, entry.name),
					bytes: entry.bytes,
					createdAt: entry.createdAt,
					uploadedBy: entry.uploadedBy,
				}));
			return c.json({ images });
		},
	)
	.put(
		"/images",
		doc({
			tag: "Wiki",
			summary: "Add a picture to the wiki",
			description: [
				"Any editor; tokens need the `wiki` scope. Send the picture's bytes as the body (not multipart) with a `Content-Length`, and its file name as `name`. It goes in the file library's `Wiki` folder (made when needed), where anyone can load it without a login; a name that is taken gets a number (`spawn (2).png`). PNG, JPEG, GIF, WebP and AVIF, at most 15 MB.",
				"",
				"Answers 201 with `file` (its `url` is what a page uses: `![what it shows](url)`).",
			].join("\n"),
			query: { name: "The picture's file name, like spawn.png" },
			ok: { 201: "Stored" },
			fails: [400, 403, 411, 413, 429, 507],
			login: true,
			requestBody: {
				required: true,
				content: {
					"application/octet-stream": {
						schema: { type: "string", format: "binary" },
					},
				},
			},
		}),
		requireUser,
		async (c) => {
			const { db, role } = c.var;
			const user = userOf(c);
			if (!canEdit(role)) return c.json({ error: "forbidden" }, 403);
			const name = normalizeFileName((c.req.query("name") ?? "").trim());
			const problem = fileNameProblem(name);
			if (problem) return c.json({ error: problem }, 400);
			if (!wikiImageType(name))
				return c.json(
					{
						error:
							"The wiki takes pictures: PNG, JPEG, GIF, WebP or AVIF files.",
					},
					400,
				);
			const folder = db.transaction((tx) => wikiFolder(tx, user.id));
			return storeUpload(c, {
				user,
				folderId: folder.id,
				name,
				onConflict: "rename",
				maxBytes: Math.min(MAX_WIKI_IMAGE_BYTES, c.var.env.MAX_FILE_BYTES),
			});
		},
	)
	.get(
		"/pages",
		doc({
			tag: "Wiki",
			summary: "List or search pages",
			description:
				'Live pages, by title; or, with `q` and/or words in `filter`, the pages that match, best first: an exact title, then titles that start with the text, then titles that contain it, then by relevance (the title counts for more than the body). `filter` is the page filter language: `key:value` matches a property (`tags:redstone`, `type:base,farm`; `a,b` is any of them), `has:key`, bare words or "phrases" search the text, `-` in front of a term leaves matching pages out. Terms side by side must all match. `next` is the `cursor` for the next page, or null.',
			fails: [400],
		}),
		validate("query", wikiPagesQuerySchema),
		(c) => {
			const { db } = c.var;
			const { q, filter, limit, cursor } = c.req.valid("query");
			const parsed = parsePageFilter(filter ?? "");
			if (!parsed.ok)
				return c.json(
					{
						error: "invalid filter",
						issues: [
							{ path: ["filter"], message: parsed.error, at: parsed.at },
						],
					},
					400,
				);
			const offset = cursor === undefined ? 0 : Number(cursor);
			const { rows, more } = searchPages(db, {
				q: q ?? "",
				filter: parsed.terms,
				limit,
				offset,
			});
			return c.json({ pages: rows, next: nextCursor(more, offset, limit) });
		},
	)
	.post(
		"/pages",
		doc({
			tag: "Wiki",
			summary: "Create a page",
			description:
				"Logged-in editors. The title is normalized (spaces and underscores are one space, the first letter is uppercase) and must not be taken by a live page (409 `reason: title_taken`, with the existing page's `slug`). Creating a page onto a slug that was an old name of a renamed page ends that redirect. Answers 400 when the title is not allowed, or the body is too long or has too many directives.",
			ok: { 201: "Created: the page" },
			fails: [400, 403, 409, 429],
			login: true,
		}),
		requireUser,
		validate("json", createWikiPageSchema),
		(c) => {
			const { db, role } = c.var;
			if (!canEdit(role)) return c.json({ error: "forbidden" }, 403);
			const user = userOf(c);
			const out = db.transaction((tx) =>
				createPage(tx, user.id, c.req.valid("json")),
			);
			if (!out.ok) {
				const f = failed(out);
				return c.json(f.body, f.status);
			}
			announcePage(c, pageEvent(out));
			return c.json(pageView(db, viewerOf(c), currentOf(db, out.pageId)), 201);
		},
	)
	.get(
		"/pages/:slug",
		doc({
			tag: "Wiki",
			summary: "Get a page",
			description:
				"The page with this slug (compared ignoring case; spaces work as `_`). An old name of a renamed page answers with the page and `redirectedFrom`. A deleted page is answered too, with `deleted: true` (its body is the last one it had); a slug whose page was deleted and since taken by another page gives that one. `canEdit` and `canDelete` say what the viewer may do. 404 if there is no page and no redirect.",
			params: { slug: "The page's slug" },
			fails: [404],
		}),
		(c) => {
			const { db } = c.var;
			const found = findPageBySlug(db, c.req.param("slug"));
			if (!found) return c.json({ error: "not found" }, 404);
			return c.json(pageView(db, viewerOf(c), found.row, found.redirectedFrom));
		},
	)
	.get(
		"/pages/:slug/linked",
		doc({
			tag: "Wiki",
			summary: "Get what links to a page on the map",
			description:
				"The features, layers and players whose page link names this page, with the section each names. Only what the viewer may see: a feature in a private layer is left out unless the viewer may see that layer, and a private layer is left out unless they may see it. A feature's `page` is the page as the map shows it (with the summary of the section). Follows old names; a deleted page has no links.",
			params: { slug: "The page's slug" },
			fails: [404],
		}),
		(c) => {
			const { db } = c.var;
			const found = findPageBySlug(db, c.req.param("slug"));
			if (!found) return c.json({ error: "not found" }, 404);
			const v = viewerOf(c);
			return c.json(
				linkedSubjects(db, { user: v.user, role: v.role }, found.row.pageId),
			);
		},
	)
	.put(
		"/pages/:slug",
		doc({
			tag: "Wiki",
			summary: "Save a page",
			description:
				'Logged-in editors. Adds a revision; a new `title` renames the page and leaves a redirect from the old slug. Send `baseRevisionId`, the `revisionId` you started from: if the page has a newer revision the answer is 409 with `{error, reason: "changed", current}`, the current page, to merge. 409 `reason: "title_taken"` when the new title belongs to another live page; 409 `reason: "deleted"` for a deleted page (restore it first). Saving what is already there changes nothing and answers 200 with the page. Works through an old name.',
			params: { slug: "The page's slug" },
			fails: [400, 403, 404, 409, 429],
			login: true,
		}),
		requireUser,
		validate("json", saveWikiPageSchema),
		(c) => {
			const { db, role } = c.var;
			if (!canEdit(role)) return c.json({ error: "forbidden" }, 403);
			const user = userOf(c);
			const found = findPageBySlug(db, c.req.param("slug"));
			if (!found) return c.json({ error: "not found" }, 404);
			const { baseRevisionId, title, body, comment } = c.req.valid("json");
			const pageId = found.row.pageId;
			const out = db.transaction((tx) => {
				const cur = currentOf(tx, pageId);
				if (baseRevisionId !== cur.revisionId)
					return { status: "changed" } as const;
				if (cur.deleted) return { status: "deleted" } as const;
				if (cur.title === normalizeTitle(title)) {
					const rev = tx
						.select({ body: pageRevisions.body })
						.from(pageRevisions)
						.where(eq(pageRevisions.id, cur.revisionId))
						.get();
					if (rev?.body === body) return { status: "same" } as const;
				}
				return {
					status: "saved",
					result: insertPageRevision(tx, pageId, user.id, {
						title,
						body,
						comment,
					}),
				} as const;
			});
			const v = viewerOf(c);
			if (out.status === "changed" || out.status === "deleted")
				return c.json(
					{
						error:
							out.status === "deleted"
								? "The page is deleted; restore it first."
								: "The page was changed since you loaded it.",
						reason: out.status,
						current: pageView(db, v, currentOf(db, pageId)),
					},
					409,
				);
			if (out.status === "saved") {
				if (!out.result.ok) {
					const f = failed(out.result);
					return c.json(f.body, f.status);
				}
				announcePage(c, pageEvent(out.result));
			}
			return c.json(pageView(db, v, currentOf(db, pageId)));
		},
	)
	.delete(
		"/pages/:slug",
		doc({
			tag: "Wiki",
			summary: "Delete a page",
			description:
				"The page's creator, or a moderator. Recorded as a revision, so the page can be restored; its slug is free for another page afterwards. Redirects to it stay and lead to the deleted page. Answers 200 with the page (`deleted: true`), also if it was already deleted.",
			params: { slug: "The page's slug" },
			fails: [403, 404, 429],
			login: true,
		}),
		requireUser,
		validate("json", wikiCommentSchema),
		(c) => {
			const { db } = c.var;
			const user = userOf(c);
			const found = findPageBySlug(db, c.req.param("slug"));
			if (!found) return c.json({ error: "not found" }, 404);
			const v = viewerOf(c);
			if (!mayRemove(v, found.row)) return c.json({ error: "forbidden" }, 403);
			const { comment } = c.req.valid("json");
			const out = db.transaction((tx) => {
				const cur = currentOf(tx, found.row.pageId);
				if (cur.deleted) return null;
				const rev = tx
					.select()
					.from(pageRevisions)
					.where(eq(pageRevisions.id, cur.revisionId))
					.get();
				if (!rev) return null;
				return insertPageRevision(tx, cur.pageId, user.id, {
					title: rev.title,
					body: rev.body,
					comment,
					deleted: true,
				});
			});
			if (out?.ok) announcePage(c, pageEvent(out));
			return c.json(pageView(db, v, currentOf(db, found.row.pageId)));
		},
	)
	.post(
		"/pages/:slug/restore",
		doc({
			tag: "Wiki",
			summary: "Restore a deleted page",
			description:
				"The page's creator, or a moderator. Brings the page back as it was before it was deleted, as a new revision. Looks for a deleted page with this slug first, so it works when another page has taken the slug since (that is a 409 `reason: title_taken`: rename or delete the other page first). Answers 200 with the page, also if it is not deleted.",
			params: { slug: "The slug of the deleted page" },
			fails: [403, 404, 409, 429],
			login: true,
		}),
		requireUser,
		validate("json", wikiCommentSchema),
		(c) => {
			const { db } = c.var;
			const user = userOf(c);
			const found = findPageBySlug(db, c.req.param("slug"), "deleted");
			if (!found) return c.json({ error: "not found" }, 404);
			const v = viewerOf(c);
			if (!mayRemove(v, found.row)) return c.json({ error: "forbidden" }, 403);
			const { comment } = c.req.valid("json");
			const pageId = found.row.pageId;
			const out = db.transaction((tx) => {
				if (!currentOf(tx, pageId).deleted) return null;
				const last = tx
					.select()
					.from(pageRevisions)
					.where(
						and(
							eq(pageRevisions.pageId, pageId),
							eq(pageRevisions.deleted, false),
						),
					)
					.orderBy(desc(pageRevisions.createdAt), desc(pageRevisions.id))
					.limit(1)
					.get();
				if (!last) return null;
				return insertPageRevision(tx, pageId, user.id, {
					title: last.title,
					body: last.body,
					comment,
				});
			});
			if (out && !out.ok) {
				const f = failed(out);
				return c.json(f.body, f.status);
			}
			if (out) announcePage(c, pageEvent(out));
			return c.json(pageView(db, v, currentOf(db, pageId)));
		},
	)
	.get(
		"/pages/:slug/history",
		doc({
			tag: "Wiki",
			summary: "Get a page's revisions",
			description:
				"Newest first, `limit` (default 50) at a time, with the author, comment, the title at the time, the body's size and its change from the revision before. `nextBefore` is set when there are older ones: pass it as `before`. Includes deletions and restorations. Follows old names.",
			params: { slug: "The page's slug" },
			fails: [400, 404],
		}),
		validate("query", wikiHistoryQuerySchema),
		(c) => {
			const { db } = c.var;
			const found = findPageBySlug(db, c.req.param("slug"));
			if (!found) return c.json({ error: "not found" }, 404);
			const { limit, before } = c.req.valid("query");
			const rows = listRevisions(
				db,
				{ pageId: found.row.pageId, before },
				limit + 1,
			);
			const page = rows.slice(0, limit);
			const body: WikiHistory = {
				pageId: found.row.pageId,
				revisions: page.map(revisionInfo),
				nextBefore: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
			};
			return c.json(body);
		},
	)
	.get(
		"/pages/:slug/backlinks",
		doc({
			tag: "Wiki",
			summary: "Get the pages that link to a page",
			description:
				"Live pages with a link to this slug or to any old name of the page, by title. Also works for a slug with no page (to see who wants it): it then lists the links to that slug. A page's links to itself are left out.",
			params: { slug: "The page's slug" },
			fails: [400],
		}),
		validate("query", wikiListQuerySchema),
		(c) => {
			const { db } = c.var;
			const slug = c.req.param("slug");
			const found = findPageBySlug(db, slug);
			const keys = found
				? [
						found.row.slugKey,
						...db
							.select({ key: pageRedirects.slugKey })
							.from(pageRedirects)
							.where(eq(pageRedirects.pageId, found.row.pageId))
							.all()
							.map((r) => r.key),
					]
				: [slugKey(slugOf(slug))];
			const { limit, cursor } = c.req.valid("query");
			const offset = cursor === undefined ? 0 : Number(cursor);
			const rows = db
				.select({ page: pageCurrent })
				.from(pageLinks)
				.innerJoin(pageCurrent, eq(pageCurrent.pageId, pageLinks.fromPageId))
				.where(
					and(
						inArray(pageLinks.toSlugKey, keys),
						eq(pageCurrent.deleted, false),
						found ? ne(pageCurrent.pageId, found.row.pageId) : undefined,
					),
				)
				.groupBy(pageCurrent.pageId)
				.orderBy(pageCurrent.slugKey)
				.limit(limit + 1)
				.offset(offset)
				.all();
			return c.json({
				pages: rows.slice(0, limit).map((r) => listItem(r.page)),
				next: nextCursor(rows.length > limit, offset, limit),
			});
		},
	)
	.get(
		"/revisions/:id",
		doc({
			tag: "Wiki",
			summary: "Get a revision",
			description:
				"One revision of a page with its full body, to read an old version, compare two, or revert (save its content as a new revision). `previousId` and `nextId` are the page's neighbouring revisions.",
			params: { id: "Revision id" },
			fails: [404],
		}),
		(c) => {
			const { db } = c.var;
			const id = parseId(c.req.param("id"));
			if (!Number.isSafeInteger(id)) return c.json({ error: "not found" }, 404);
			const row = listRevisions(db, { id }, 1)[0];
			if (!row) return c.json({ error: "not found" }, 404);
			const full = db
				.select({ body: pageRevisions.body })
				.from(pageRevisions)
				.where(eq(pageRevisions.id, id))
				.get();
			// Neighbours in the order the revisions were made (imported ones may be older than their ids say).
			const neighbour = (older: boolean) =>
				db
					.select({ id: pageRevisions.id })
					.from(pageRevisions)
					.where(
						and(
							eq(pageRevisions.pageId, row.pageId),
							older
								? sql`(${pageRevisions.createdAt}, ${pageRevisions.id}) < (${row.createdAt}, ${id})`
								: sql`(${pageRevisions.createdAt}, ${pageRevisions.id}) > (${row.createdAt}, ${id})`,
						),
					)
					.orderBy(
						...(older
							? [desc(pageRevisions.createdAt), desc(pageRevisions.id)]
							: [asc(pageRevisions.createdAt), asc(pageRevisions.id)]),
					)
					.limit(1)
					.get()?.id ?? null;
			const body: WikiRevision = {
				...revisionInfo(row),
				body: full?.body ?? "",
				previousId: neighbour(true),
				nextId: neighbour(false),
			};
			return c.json(body);
		},
	)
	.post(
		"/resolve",
		doc({
			tag: "Wiki",
			summary: "Check which slugs have pages",
			description:
				"For showing links to missing pages: up to 500 slugs (or titles) at once, answered in the same order as `{pages: [{slug, exists, target?, deleted?}]}`. `exists` is true when a live page has the slug, or the slug is an old name of a live page (then `target` is the page's current slug). `deleted` is set when the page it names was deleted (`exists` is false). A read: it needs no login, no `wiki` scope, and works in maintenance mode. Lookups are limited per client (429 when there are too many; the limit is shared with `POST /directive`).",
			fails: [400, 429],
		}),
		validate("json", resolveWikiSlugsSchema),
		(c) => {
			const { db, svc } = c.var;
			if (!svc.wikiReadLimiter.hit(clientKey(c)))
				return c.json({ error: TOO_MANY_LOOKUPS }, 429);
			const { slugs } = c.req.valid("json");
			const keyed = slugs.map((slug) => ({ slug, key: slugKey(slugOf(slug)) }));
			const keys = [
				...new Set(keyed.map((k) => k.key).filter((k) => k !== "")),
			];
			const live = new Map<string, true>();
			const deleted = new Set<string>();
			const redirects = new Map<string, { slug: string; deleted: boolean }>();
			if (keys.length > 0) {
				for (const r of db
					.select({ key: pageCurrent.slugKey, deleted: pageCurrent.deleted })
					.from(pageCurrent)
					.where(inArray(pageCurrent.slugKey, keys))
					.all()) {
					if (r.deleted) deleted.add(r.key);
					else live.set(r.key, true);
				}
				for (const r of db
					.select({
						key: pageRedirects.slugKey,
						slug: pageCurrent.slug,
						deleted: pageCurrent.deleted,
					})
					.from(pageRedirects)
					.innerJoin(pageCurrent, eq(pageCurrent.pageId, pageRedirects.pageId))
					.where(inArray(pageRedirects.slugKey, keys))
					.all())
					redirects.set(r.key, { slug: r.slug, deleted: r.deleted });
			}
			// Every player has a page (Player:<name>), whether or not anyone has written it.
			const playerNames = keys
				.filter((k) => k.startsWith("player:"))
				.map((k) => k.slice("player:".length));
			const players = new Set(
				playerNames.length === 0
					? []
					: db
							.all<{ name: string }>(
								sql`SELECT lower(name) AS name FROM players WHERE lower(name) IN (${sql.join(
									playerNames.map((n) => sql`${n}`),
									sql`, `,
								)})`,
							)
							.map((r) => `player:${r.name}`),
			);
			const pages = keyed.map(({ slug, key }): WikiResolved => {
				if (live.has(key)) return { slug, exists: true };
				const redirect = redirects.get(key);
				if (redirect)
					return redirect.deleted
						? { slug, exists: false, target: redirect.slug, deleted: true }
						: { slug, exists: true, target: redirect.slug };
				if (players.has(key)) return { slug, exists: true };
				if (deleted.has(key)) return { slug, exists: false, deleted: true };
				return { slug, exists: false };
			});
			return c.json({ pages });
		},
	)
	.post(
		"/directive",
		doc({
			tag: "Wiki",
			summary: "Get the data of a directive",
			description:
				"The data a `::features`, `::pages` or `::map` directive shows, for its `attributes` as written in the markup, as the viewer may see it. `features`: `filter`, `dimension` (default all), `columns` (a list of name, owner, builders, coordinates, layer, page, summary), `sort` (a column, default name); answers the matching features as `rows`, at most 500, with `total` and `truncated`. `pages`: `filter` (the page filter of `GET /pages`), `sort` (title or updated), `limit`; answers `pages`, `total`, `truncated`. `map`: `filter`, `dimension` (default: the map's default); answers the padded `bounds` of the matching features, their `featureIds`, an `imageUrl` (a picture framed on them) and a `mapUrl` (the map opened there). An unknown name answers 404. A read: no login, no `wiki` scope, works in maintenance. Lookups are limited per client (429), shared with `POST /resolve`; answers are reused until the map's data changes.",
			ok: { 200: "The directive's data" },
			fails: [400, 404, 429],
		}),
		validate("json", directiveRequestSchema),
		(c) => {
			const { db, env, svc, user, role } = c.var;
			if (!svc.wikiReadLimiter.hit(clientKey(c)))
				return c.json({ error: TOO_MANY_LOOKUPS }, 429);
			const { name, attributes } = c.req.valid("json");
			const directive = DIRECTIVES.find((d) => d === name);
			if (directive === undefined)
				return c.json({ error: "unknown directive" }, 404);
			const viewer = { user, role };
			const key = directiveKey(
				svc.events.changes(),
				role,
				visibleLayerIdsOf(db, viewer),
				directive,
				attributes,
			);
			let out = svc.directiveCache.get(key);
			if (out === undefined) {
				out = directiveData(db, env.MAX_ZOOM, viewer, directive, attributes);
				svc.directiveCache.set(key, out);
			}
			return out.ok ? c.json(out.data) : c.json(out.body, out.status);
		},
	)
	.get(
		"/recent",
		doc({
			tag: "Wiki",
			summary: "Recent changes",
			description:
				"Revisions of all pages, newest first, `limit` (default 50) at a time; `nextBefore` is the `before` for the next page. `currentSlug` is where the page is now, `created` is true for a page's first revision.",
			fails: [400],
		}),
		validate("query", wikiRecentQuerySchema),
		(c) => {
			const { db } = c.var;
			const { limit, before } = c.req.valid("query");
			const rows = listRevisions(db, { before }, limit + 1);
			const page = rows.slice(0, limit);
			const changes: WikiChange[] = page.map((r) => ({
				...revisionInfo(r),
				currentSlug: r.currentSlug,
				created: r.prevSize === null,
			}));
			return c.json({
				changes,
				nextBefore: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
			});
		},
	)
	.get(
		"/missing",
		doc({
			tag: "Wiki",
			summary: "Pages that are linked but do not exist",
			description:
				"Slugs that live pages link to, that no live page has and no redirect leads from, most linked first. `slug` is one spelling of it as written in a link, `count` how many pages link to it. Use `GET /pages/{slug}/backlinks` to see who.",
			fails: [400],
		}),
		validate("query", wikiListQuerySchema),
		(c) => {
			const { db } = c.var;
			const { limit, cursor } = c.req.valid("query");
			const offset = cursor === undefined ? 0 : Number(cursor);
			const rows = db.all<{ slug: string; count: number }>(sql`
				SELECT min(to_slug) AS slug, count(DISTINCT from_page_id) AS count
				FROM page_links
				WHERE to_slug_key NOT IN (SELECT slug_key FROM page_current WHERE deleted = 0)
					AND to_slug_key NOT IN (SELECT slug_key FROM page_redirects)
					AND to_slug_key NOT IN (SELECT 'player:' || lower(name) FROM players)
				GROUP BY to_slug_key
				ORDER BY count DESC, to_slug_key
				LIMIT ${limit + 1} OFFSET ${offset}`);
			return c.json({
				missing: rows.slice(0, limit),
				next: nextCursor(rows.length > limit, offset, limit),
			});
		},
	)
	.get(
		"/tags",
		doc({
			tag: "Wiki",
			summary: "Tags in use",
			description:
				"The values of the `tags` property of live pages with how many pages have each, most used first (at most 1000). Tags are compared ignoring case; `tag` is one of the spellings. Use `GET /pages?filter=tags:<tag>` for the pages.",
		}),
		(c) => {
			const tags = c.var.db.all<{ tag: string; count: number }>(sql`
				SELECT min(value) AS tag, count(DISTINCT page_id) AS count
				FROM page_properties WHERE key = 'tags'
				GROUP BY value_key ORDER BY count DESC, value_key LIMIT 1000`);
			return c.json({ tags });
		},
	)
	.get(
		"/home",
		doc({
			tag: "Wiki",
			summary: "Get the front page",
			description:
				"The page shown at `/wiki`: its `slug` and `pageId`, both null if none is set or it has been deleted.",
		}),
		(c) => {
			const { db } = c.var;
			const row = db
				.select({ slug: pageCurrent.slug, pageId: pageCurrent.pageId })
				.from(mapInfo)
				.innerJoin(pageCurrent, eq(pageCurrent.pageId, mapInfo.homePageId))
				.where(
					and(eq(mapInfo.id, c.var.map.id), eq(pageCurrent.deleted, false)),
				)
				.get();
			return c.json({ slug: row?.slug ?? null, pageId: row?.pageId ?? null });
		},
	)
	.put(
		"/home",
		doc({
			tag: "Wiki",
			summary: "Set the front page",
			description:
				"Owners (tokens need `manage`). `slug` names a live page (old names work), or is null to clear it. 404 if there is no such live page.",
			fails: [400, 403, 404, 429],
			login: true,
		}),
		requireUser,
		validate("json", setWikiHomeSchema),
		(c) => {
			const { db, role, map } = c.var;
			if (!canManage(role)) return c.json({ error: "forbidden" }, 403);
			const { slug } = c.req.valid("json");
			let page: PageCurrentRow | null = null;
			if (slug !== null) {
				const found = findPageBySlug(db, slug);
				if (!found || found.row.deleted)
					return c.json({ error: "not found" }, 404);
				page = found.row;
			}
			db.update(mapInfo)
				.set({ homePageId: page?.pageId ?? null })
				.where(eq(mapInfo.id, map.id))
				.run();
			announceWiki(c, {
				kind: "home",
				pageId: page?.pageId ?? null,
				slug: page?.slug ?? null,
				previousSlug: null,
				deleted: false,
				revisionId: null,
			});
			return c.json({ slug: page?.slug ?? null, pageId: page?.pageId ?? null });
		},
	);
