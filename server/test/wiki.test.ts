import { afterAll, describe, expect, test } from "bun:test";
import type { TokenScope } from "@blockmap/shared";
import { MAX_DIRECTIVES, MAX_PAGE_BODY } from "@blockmap/shared/wiki";
import { sql } from "drizzle-orm";
import { deleteAccount } from "../src/account";
import { createApiToken } from "../src/auth/tokens";
import type { Db } from "../src/db/client";
import {
	pageCurrent,
	pageLinks,
	pageProperties,
	pageRedirects,
} from "../src/db/schema";
import type { Envelope, Events } from "../src/events";
import { rebuildPageIndex } from "../src/pages";
import {
	type Auth,
	addMember,
	call,
	cleanupTempDirs,
	makeTestApp,
	makeUser,
} from "./helpers";

afterAll(cleanupTempDirs);

async function boot() {
	const t = makeTestApp();
	const editor = await makeUser(t.db, "editor");
	const other = await makeUser(t.db, "other");
	const mod = await makeUser(t.db, "mod");
	await addMember(t, "mod", "moderator");
	const owner = await makeUser(t.db, "owner");
	await addMember(t, "owner", "owner");
	return { ...t, editor, other, mod, owner };
}
type App = Awaited<ReturnType<typeof boot>>;

const IRON_FARM = `---
tags: redstone, farm
type: base
---
An iron farm for the village.

## Layout

It has [[Redstone clock#Timing|a clock]] and [[Iron mine]].
`;

const create = (t: App, user: Auth, title: string, body = "", comment = "") =>
	call(t, user, "POST", "/api/wiki/pages", { title, body, comment });

const save = (
	t: App,
	user: Auth,
	slug: string,
	baseRevisionId: number,
	title: string,
	body: string,
	comment = "",
) =>
	call(t, user, "PUT", `/api/wiki/pages/${encodeURIComponent(slug)}`, {
		baseRevisionId,
		title,
		body,
		comment,
	});

const get = (t: App, slug: string, user: Auth = null) =>
	call(t, user, "GET", `/api/wiki/pages/${encodeURIComponent(slug)}`);

const remove = (t: App, user: Auth, slug: string) =>
	call(t, user, "DELETE", `/api/wiki/pages/${encodeURIComponent(slug)}`, {});

const restore = (t: App, user: Auth, slug: string) =>
	call(t, user, "POST", `/api/wiki/pages/${encodeURIComponent(slug)}/restore`, {
		comment: "",
	});

const search = (t: App, query: string, user: Auth = null) =>
	call(t, user, "GET", `/api/wiki/pages?${query}`);

async function scoped(t: App, userId: string, scopes: TokenScope[]) {
	const { token } = await createApiToken(t.db, userId, "scoped", null, scopes);
	return { auth: { Authorization: `Bearer ${token}` } };
}

/** Creates a page as `user` and returns its first revision id. */
async function made(t: App, user: Auth, title: string, body = "") {
	const res = await create(t, user, title, body);
	expect(res.status).toBe(201);
	return res.body.revisionId as number;
}

describe("creating and reading pages", () => {
	test("a new page is read back by any spelling of its slug", async () => {
		const t = await boot();
		const res = await create(t, t.editor, "iron farm", IRON_FARM, "first");
		expect(res.status).toBe(201);
		expect(res.body).toMatchObject({
			slug: "Iron_farm",
			title: "Iron farm",
			summary: "An iron farm for the village.",
			properties: { tags: "redstone, farm", type: "base" },
			body: IRON_FARM,
			deleted: false,
			createdBy: "editor",
			author: { id: "editor", username: "editor" },
			canEdit: true,
			canDelete: true,
		});

		for (const slug of ["Iron_farm", "iron_farm", "Iron farm", "IRON_FARM"]) {
			const got = await get(t, slug);
			expect(got.status, slug).toBe(200);
			expect(got.body.slug).toBe("Iron_farm");
			expect(got.body.redirectedFrom).toBeUndefined();
			expect(got.body.canEdit).toBe(false);
		}
		const asEditor = await get(t, "Iron_farm", t.editor);
		expect(asEditor.body.canEdit).toBe(true);
		expect(asEditor.body.canDelete).toBe(true);
		const asOther = await get(t, "Iron_farm", t.other);
		expect(asOther.body.canDelete).toBe(false);
	});

	test("a page with no body has an empty summary", async () => {
		const t = await boot();
		await made(t, t.editor, "Empty");
		const got = await get(t, "Empty");
		expect(got.body).toMatchObject({ body: "", summary: "", properties: {} });
	});

	test("missing pages answer 404", async () => {
		const t = await boot();
		const res = await get(t, "Nothing here");
		expect(res.status).toBe(404);
		expect(res.body).toEqual({ error: "not found" });
	});

	test("creating needs a login", async () => {
		const t = await boot();
		const res = await create(t, null, "Iron farm");
		expect(res.status).toBe(401);
	});

	test("a token needs the wiki scope to create", async () => {
		const t = await boot();
		const readOnly = await scoped(t, "editor", ["read", "features"]);
		const denied = await create(t, readOnly, "Iron farm");
		expect(denied.status).toBe(403);
		expect(denied.body.error).toContain("wiki");

		const wiki = await scoped(t, "editor", ["wiki"]);
		const created = await create(t, wiki, "Iron farm");
		expect(created.status).toBe(201);
	});

	test("titles and bodies are checked", async () => {
		const t = await boot();
		const bad = [
			{ title: "" },
			{ title: "   " },
			{ title: "Iron [farm]" },
			{ title: "Iron | farm" },
			{ title: "Iron#farm" },
			{ title: "Iron/farm" },
			{ title: "Special:Farm" },
		];
		for (const b of bad) {
			const res = await call(t, t.editor, "POST", "/api/wiki/pages", {
				body: "",
				comment: "",
				...b,
			});
			expect(res.status, JSON.stringify(b)).toBe(400);
			expect(res.body.issues[0].path).toEqual(["title"]);
		}
		const long = await create(
			t,
			t.editor,
			"Big",
			"x".repeat(MAX_PAGE_BODY + 1),
		);
		expect(long.status).toBe(400);
		const many = Array.from(
			{ length: MAX_DIRECTIVES + 1 },
			() => ":note[x]",
		).join("\n\n");
		const directives = await create(t, t.editor, "Many", many);
		expect(directives.status).toBe(400);
		expect(directives.body.issues[0].path).toEqual(["body"]);
		expect((await get(t, "Big")).status).toBe(404);
	});

	test("a title that is taken is refused, whatever its spelling", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron farm");
		const res = await create(t, t.other, "IRON_FARM");
		expect(res.status).toBe(409);
		expect(res.body).toMatchObject({
			reason: "title_taken",
			slug: "Iron_farm",
		});
	});
});

describe("saving revisions", () => {
	test("a save adds a revision and changes what is read", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const res = await save(t, t.editor, "Iron farm", rev1, "Iron farm", "Two.");
		expect(res.status).toBe(200);
		expect(res.body.body).toBe("Two.");
		expect(res.body.revisionId).not.toBe(rev1);
		expect((await get(t, "Iron farm")).body.body).toBe("Two.");
		const history = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Iron_farm/history",
		);
		expect(history.body.revisions).toHaveLength(2);
	});

	test("a stale base revision is refused with the current page", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const rev2 = (
			await save(t, t.editor, "Iron farm", rev1, "Iron farm", "Two.")
		).body.revisionId;
		const stale = await save(
			t,
			t.other,
			"Iron farm",
			rev1,
			"Iron farm",
			"Mine.",
		);
		expect(stale.status).toBe(409);
		expect(stale.body.reason).toBe("changed");
		expect(stale.body.current).toMatchObject({
			revisionId: rev2,
			body: "Two.",
		});
		expect((await get(t, "Iron farm")).body.body).toBe("Two.");
	});

	test("saving what is already there adds no revision", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const res = await save(t, t.editor, "Iron farm", rev1, "Iron farm", "One.");
		expect(res.status).toBe(200);
		expect(res.body.revisionId).toBe(rev1);
		const history = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Iron_farm/history",
		);
		expect(history.body.revisions).toHaveLength(1);
	});

	test("a save needs a base revision and a login", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const noBase = await call(t, t.editor, "PUT", "/api/wiki/pages/Iron_farm", {
			title: "Iron farm",
			body: "Two.",
		});
		expect(noBase.status).toBe(400);
		const anon = await save(t, null, "Iron farm", rev1, "Iron farm", "Two.");
		expect(anon.status).toBe(401);
	});

	test("a deleted page is not saved until it is restored", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron farm", "One.");
		const gone = await remove(t, t.editor, "Iron farm");
		const res = await save(
			t,
			t.editor,
			"Iron farm",
			gone.body.revisionId,
			"Iron farm",
			"Two.",
		);
		expect(res.status).toBe(409);
		expect(res.body.reason).toBe("deleted");
	});

	test("a save through a redirect works on the page it leads to", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const renamed = await save(
			t,
			t.editor,
			"Iron farm",
			rev1,
			"Iron mine",
			"One.",
		);
		const res = await save(
			t,
			t.editor,
			"Iron farm",
			renamed.body.revisionId,
			"Iron farm",
			"Back.",
		);
		expect(res.status).toBe(200);
		expect(res.body.slug).toBe("Iron_farm");
		expect((await get(t, "Iron mine")).body.redirectedFrom).toBe("Iron_mine");
	});
});

describe("renaming and redirects", () => {
	test("renaming leaves a redirect from the old slug", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "Body.");
		const renamed = await save(
			t,
			t.editor,
			"Iron_farm",
			rev1,
			"Iron mine",
			"Body.",
		);
		expect(renamed.body.slug).toBe("Iron_mine");

		const old = await get(t, "Iron farm");
		expect(old.status).toBe(200);
		expect(old.body).toMatchObject({
			slug: "Iron_mine",
			redirectedFrom: "Iron_farm",
			body: "Body.",
		});
		expect((await get(t, "Iron mine")).body.redirectedFrom).toBeUndefined();
	});

	test("a page renamed twice redirects from both old names", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "Body.");
		const rev2 = (
			await save(t, t.editor, "Iron_farm", rev1, "Iron mine", "Body.")
		).body.revisionId;
		await save(t, t.editor, "Iron_mine", rev2, "Gold mine", "Body.");
		const first = await get(t, "Iron_farm");
		expect(first.body).toMatchObject({
			slug: "Gold_mine",
			redirectedFrom: "Iron_farm",
		});
		const second = await get(t, "Iron_mine");
		expect(second.body).toMatchObject({
			slug: "Gold_mine",
			redirectedFrom: "Iron_mine",
		});
	});

	test("renaming onto a title that is taken is refused", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "Body.");
		await made(t, t.other, "Taken");
		const res = await save(t, t.editor, "Iron_farm", rev1, "taken", "Body.");
		expect(res.status).toBe(409);
		expect(res.body).toMatchObject({ reason: "title_taken", slug: "Taken" });
		expect((await get(t, "Iron farm")).body.slug).toBe("Iron_farm");
	});

	test("a change of case alone renames without a redirect", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "Body.");
		const res = await save(
			t,
			t.editor,
			"Iron_farm",
			rev1,
			"IRON farm",
			"Body.",
		);
		expect(res.status).toBe(200);
		const got = await get(t, "iron_farm");
		expect(got.body.slug).toBe("IRON_farm");
		expect(got.body.redirectedFrom).toBeUndefined();
	});

	test("creating a page on an old name ends its redirect", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", "Body.");
		await save(t, t.editor, "Iron_farm", rev1, "Iron mine", "Body.");
		await made(t, t.other, "Iron farm", "New.");
		const got = await get(t, "Iron farm");
		expect(got.body).toMatchObject({
			slug: "Iron_farm",
			body: "New.",
			createdBy: "other",
		});
		expect(got.body.redirectedFrom).toBeUndefined();
		expect((await get(t, "Iron mine")).body.slug).toBe("Iron_mine");
	});
});

describe("deleting and restoring", () => {
	test("the creator can delete a page; its slug is then free", async () => {
		const t = await boot();
		await made(t, t.editor, "Temp", "x");
		const res = await remove(t, t.editor, "Temp");
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ deleted: true, body: "x" });

		const got = await get(t, "Temp");
		expect(got.body).toMatchObject({
			deleted: true,
			body: "x",
			canEdit: false,
		});
		const found = await search(t, "q=Temp");
		expect(found.body.pages).toEqual([]);

		await made(t, t.other, "Temp", "Fresh.");
		expect((await get(t, "Temp")).body).toMatchObject({
			deleted: false,
			body: "Fresh.",
			createdBy: "other",
		});
	});

	test("delete and restore need no body", async () => {
		const t = await boot();
		await made(t, t.editor, "Temp", "x");
		const deleted = await t.app.request("/api/wiki/pages/Temp", {
			method: "DELETE",
			headers: t.editor.auth,
		});
		expect(deleted.status).toBe(200);
		const back = await t.app.request("/api/wiki/pages/Temp/restore", {
			method: "POST",
			headers: t.editor.auth,
		});
		expect(back.status).toBe(200);
		expect((await back.json()).deleted).toBe(false);
	});

	test("deleting needs the creator or a moderator", async () => {
		const t = await boot();
		await made(t, t.editor, "Temp");
		expect((await remove(t, null, "Temp")).status).toBe(401);
		expect((await remove(t, t.other, "Temp")).status).toBe(403);
		expect((await get(t, "Temp")).body.deleted).toBe(false);
		expect((await remove(t, t.mod, "Temp")).status).toBe(200);
	});

	test("restoring brings back the page as it was, as a new revision", async () => {
		const t = await boot();
		await made(t, t.editor, "Temp", "x");
		await remove(t, t.mod, "Temp");

		expect((await restore(t, null, "Temp")).status).toBe(401);
		expect((await restore(t, t.other, "Temp")).status).toBe(403);

		const res = await restore(t, t.editor, "Temp");
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ deleted: false, body: "x" });

		const history = await call(t, null, "GET", "/api/wiki/pages/Temp/history");
		expect(
			history.body.revisions.map((r: { deleted: boolean }) => r.deleted),
		).toEqual([false, true, false]);
	});

	test("restoring a live page changes nothing", async () => {
		const t = await boot();
		const rev = await made(t, t.editor, "Temp", "x");
		const res = await restore(t, t.editor, "Temp");
		expect(res.status).toBe(200);
		expect(res.body.revisionId).toBe(rev);
	});

	test("restoring onto a slug another page has taken is refused", async () => {
		const t = await boot();
		await made(t, t.editor, "Temp", "old");
		await remove(t, t.editor, "Temp");
		await made(t, t.other, "Temp", "new");

		const blocked = await restore(t, t.editor, "Temp");
		expect(blocked.status).toBe(409);
		expect(blocked.body).toMatchObject({ reason: "title_taken", slug: "Temp" });

		const moved = await save(
			t,
			t.other,
			"Temp",
			(await get(t, "Temp")).body.revisionId,
			"Temp two",
			"new",
		);
		expect(moved.status).toBe(200);
		const back = await restore(t, t.editor, "Temp");
		expect(back.status).toBe(200);
		expect(back.body).toMatchObject({
			slug: "Temp",
			body: "old",
			createdBy: "editor",
		});
		expect((await get(t, "Temp two")).body.body).toBe("new");
	});
});

describe("history", () => {
	test("revisions are listed newest first, a page at a time, with size changes", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Hist", "a");
		const rev2 = (await save(t, t.editor, "Hist", rev1, "Hist", "b", "more"))
			.body.revisionId;
		const rev3 = (await save(t, t.editor, "Hist", rev2, "Hist", "abc")).body
			.revisionId;

		const first = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Hist/history?limit=2",
		);
		expect(first.status).toBe(200);
		expect(first.body.pageId).toEqual(expect.any(Number));
		expect(first.body.revisions.map((r: { id: number }) => r.id)).toEqual([
			rev3,
			rev2,
		]);
		expect(first.body.revisions[1]).toMatchObject({
			comment: "more",
			size: 1,
			sizeDelta: 0,
			author: { id: "editor" },
		});
		expect(first.body.revisions[0]).toMatchObject({ size: 3, sizeDelta: 2 });
		expect(first.body.nextBefore).toBe(rev2);

		const second = await call(
			t,
			null,
			"GET",
			`/api/wiki/pages/Hist/history?limit=2&before=${rev2}`,
		);
		expect(second.body.revisions).toHaveLength(1);
		expect(second.body.revisions[0]).toMatchObject({ id: rev1, sizeDelta: 1 });
		expect(second.body.nextBefore).toBeNull();

		expect(
			(await call(t, null, "GET", "/api/wiki/pages/Hist/history?limit=0"))
				.status,
		).toBe(400);
		expect(
			(await call(t, null, "GET", "/api/wiki/pages/Nope/history")).status,
		).toBe(404);
	});

	test("a revision shows its body and its neighbours", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Hist", "a");
		const rev2 = (await save(t, t.editor, "Hist", rev1, "Hist", "b")).body
			.revisionId;
		const got = await call(t, null, "GET", `/api/wiki/revisions/${rev2}`);
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({
			id: rev2,
			body: "b",
			previousId: rev1,
			nextId: null,
		});
		const first = await call(t, null, "GET", `/api/wiki/revisions/${rev1}`);
		expect(first.body).toMatchObject({
			body: "a",
			previousId: null,
			nextId: rev2,
		});
		expect(
			(await call(t, null, "GET", "/api/wiki/revisions/999999")).status,
		).toBe(404);
		expect((await call(t, null, "GET", "/api/wiki/revisions/abc")).status).toBe(
			404,
		);
	});

	test("recent changes say which revision created a page and where it is now", async () => {
		const t = await boot();
		const a1 = await made(t, t.editor, "Alpha", "a");
		const b1 = await made(t, t.other, "Beta", "b");
		await save(t, t.editor, "Alpha", a1, "Alpha two", "a2");

		const res = await call(t, null, "GET", "/api/wiki/recent");
		expect(res.status).toBe(200);
		expect(res.body.nextBefore).toBeNull();
		const [latest, second, first] = res.body.changes;
		expect(latest).toMatchObject({
			title: "Alpha two",
			currentSlug: "Alpha_two",
			created: false,
		});
		expect(second).toMatchObject({
			id: b1,
			currentSlug: "Beta",
			created: true,
			author: { id: "other" },
		});
		expect(first).toMatchObject({
			title: "Alpha",
			currentSlug: "Alpha_two",
			created: true,
		});

		const older = await call(
			t,
			null,
			"GET",
			`/api/wiki/recent?limit=1&before=${latest.id}`,
		);
		expect(older.body.changes[0].id).toBe(b1);
		expect(older.body.nextBefore).toBe(b1);
	});
});

describe("backlinks, missing pages and resolving", () => {
	async function linked(t: App) {
		await made(t, t.editor, "Iron mine", "Mine.");
		await made(t, t.editor, "Iron farm", IRON_FARM);
		await made(t, t.other, "Village", "Near [[Nowhere]] and [[Iron mine]].");
	}

	test("backlinks list the pages that link to a page, without itself", async () => {
		const t = await boot();
		await linked(t);
		const rev = (await get(t, "Iron mine")).body.revisionId;
		await save(
			t,
			t.editor,
			"Iron mine",
			rev,
			"Iron mine",
			"See [[Iron mine]].",
		);

		const res = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Iron_mine/backlinks",
		);
		expect(res.status).toBe(200);
		expect(res.body.pages.map((p: { slug: string }) => p.slug)).toEqual([
			"Iron_farm",
			"Village",
		]);
	});

	test("backlinks follow redirects after a rename", async () => {
		const t = await boot();
		await linked(t);
		const rev = (await get(t, "Iron mine")).body.revisionId;
		await save(t, t.editor, "Iron mine", rev, "Gold mine", "Mine.");

		const slugs = async (path: string) =>
			(await call(t, null, "GET", path)).body.pages.map(
				(p: { slug: string }) => p.slug,
			);
		expect(await slugs("/api/wiki/pages/Gold_mine/backlinks")).toEqual([
			"Iron_farm",
			"Village",
		]);
		expect(await slugs("/api/wiki/pages/Iron_mine/backlinks")).toEqual([
			"Iron_farm",
			"Village",
		]);
	});

	test("missing pages are the links that no page answers", async () => {
		const t = await boot();
		await linked(t);
		const res = await call(t, null, "GET", "/api/wiki/missing");
		expect(res.status).toBe(200);
		expect(res.body.missing).toEqual([
			{ slug: "Nowhere", count: 1 },
			{ slug: "Redstone_clock", count: 1 },
		]);

		await made(t, t.editor, "Nowhere");
		const after = await call(t, null, "GET", "/api/wiki/missing");
		expect(after.body.missing.map((m: { slug: string }) => m.slug)).toEqual([
			"Redstone_clock",
		]);
		const wanted = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Nowhere/backlinks",
		);
		expect(wanted.body.pages.map((p: { slug: string }) => p.slug)).toEqual([
			"Village",
		]);
	});

	test("a slug nobody links to has no backlinks", async () => {
		const t = await boot();
		const res = await call(t, null, "GET", "/api/wiki/pages/Nobody/backlinks");
		expect(res.body).toEqual({ pages: [], next: null });
	});

	test("a link in a property value is a link: backlinks, missing pages, and after a rebuild", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron mine", "Mine.");
		await made(
			t,
			t.editor,
			"Iron farm",
			"---\nsupplies: [[Iron mine]], [[Gold mine]]\n---\nNo links here.\n",
		);
		const slugs = async (path: string) =>
			(await call(t, null, "GET", path)).body.pages.map(
				(p: { slug: string }) => p.slug,
			);
		expect(await slugs("/api/wiki/pages/Iron_mine/backlinks")).toEqual([
			"Iron_farm",
		]);
		expect(await slugs("/api/wiki/pages/Gold_mine/backlinks")).toEqual([
			"Iron_farm",
		]);
		const missing = await call(t, null, "GET", "/api/wiki/missing");
		expect(missing.body.missing).toEqual([{ slug: "Gold_mine", count: 1 }]);

		rebuildPageIndex(t.db);
		expect(await slugs("/api/wiki/pages/Iron_mine/backlinks")).toEqual([
			"Iron_farm",
		]);
		expect(
			(await call(t, null, "GET", "/api/wiki/missing")).body.missing,
		).toEqual([{ slug: "Gold_mine", count: 1 }]);
	});

	test("resolve says which slugs exist, redirect and were deleted", async () => {
		const t = await boot();
		await linked(t);
		const rev = (await get(t, "Iron mine")).body.revisionId;
		await save(t, t.editor, "Iron mine", rev, "Gold mine", "Mine.");
		await made(t, t.editor, "Doomed");
		await remove(t, t.editor, "Doomed");

		const res = await call(t, null, "POST", "/api/wiki/resolve", {
			slugs: ["Gold mine", "Iron mine", "Redstone clock", "Doomed", "Nowhere"],
		});
		expect(res.status).toBe(200);
		expect(res.body.pages).toEqual([
			{ slug: "Gold mine", exists: true },
			{ slug: "Iron mine", exists: true, target: "Gold_mine" },
			{ slug: "Redstone clock", exists: false },
			{ slug: "Doomed", exists: false, deleted: true },
			{ slug: "Nowhere", exists: false },
		]);
	});

	test("resolve is a read and takes at most 500 slugs", async () => {
		const t = await boot();
		const ok = await call(t, null, "POST", "/api/wiki/resolve", { slugs: [] });
		expect(ok.body).toEqual({ pages: [] });
		const many = Array.from({ length: 501 }, (_, i) => `Page ${i}`);
		const tooMany = await call(t, null, "POST", "/api/wiki/resolve", {
			slugs: many,
		});
		expect(tooMany.status).toBe(400);
	});
});

describe("search and page filters", () => {
	async function library(t: App) {
		await made(t, t.editor, "Redstone", "Basics.");
		await made(t, t.editor, "Redstone clock", "Timing.");
		await made(t, t.editor, "Pistons and redstone", "Moving blocks.");
		await made(t, t.editor, "Farm", "Uses redstone for the gate.");
		await made(t, t.editor, "Unrelated", "Nothing.");
	}

	const titles = (res: { body: { pages: { title: string }[] } }) =>
		res.body.pages.map((p) => p.title);

	test("the best match is the exact title, then titles that start with it, then titles that contain it, then the text", async () => {
		const t = await boot();
		await library(t);
		const res = await search(t, "q=Redstone");
		expect(res.status).toBe(200);
		expect(titles(res)).toEqual([
			"Redstone",
			"Redstone clock",
			"Pistons and redstone",
			"Farm",
		]);
	});

	test("every word must match, and the last one may be a prefix", async () => {
		const t = await boot();
		await library(t);
		expect(titles(await search(t, "q=redstone%20clock"))).toEqual([
			"Redstone clock",
		]);
		expect(titles(await search(t, "q=moving"))).toEqual([
			"Pistons and redstone",
		]);
		const prefix = titles(await search(t, "q=redst"));
		expect(prefix.slice(0, 2).sort()).toEqual(["Redstone", "Redstone clock"]);
		expect(prefix.slice(2)).toEqual(["Pistons and redstone", "Farm"]);
	});

	test("deleted pages are not found; renamed ones are found by their new title", async () => {
		const t = await boot();
		await library(t);
		await remove(t, t.editor, "Redstone");
		expect(titles(await search(t, "q=Redstone"))).not.toContain("Redstone");

		const rev = (await get(t, "Farm")).body.revisionId;
		await save(t, t.editor, "Farm", rev, "Gate", "Uses redstone for the gate.");
		expect(titles(await search(t, "q=gate"))).toEqual(["Gate"]);
		expect(titles(await search(t, "q=Farm"))).not.toContain("Gate");
	});

	test("a quoted phrase or a negated word in the filter searches the text", async () => {
		const t = await boot();
		await library(t);
		const phrase = await search(
			t,
			`filter=${encodeURIComponent('"moving blocks"')}`,
		);
		expect(titles(phrase)).toEqual(["Pistons and redstone"]);
		const without = await search(
			t,
			`filter=${encodeURIComponent("-redstone")}`,
		);
		expect(titles(without).sort()).toEqual(["Unrelated"]);
	});

	test("bad input to search answers no pages, not an error", async () => {
		const t = await boot();
		await library(t);
		const none = await search(t, "q=%22%22");
		expect(none.status).toBe(200);
		expect(none.body.pages).toEqual([]);
	});

	test("the filter matches properties; tags ignore case and lists match any value", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron farm", IRON_FARM);
		await made(
			t,
			t.editor,
			"Gold farm",
			"---\ntags: Farm\ntype: base\n---\nGold.",
		);
		await made(t, t.editor, "Village", "---\ntype: town\n---\nA town.");
		const cases: [string, string[]][] = [
			["tags:redstone", ["Iron_farm"]],
			["tag:FARM", ["Gold_farm", "Iron_farm"]],
			["type:base,town", ["Gold_farm", "Iron_farm", "Village"]],
			["has:tags", ["Gold_farm", "Iron_farm"]],
			["-tags:farm", ["Village"]],
			["tags:farm type:base", ["Gold_farm", "Iron_farm"]],
			["tags:farm -type:base", []],
		];
		for (const [filter, expected] of cases) {
			const res = await search(t, `filter=${encodeURIComponent(filter)}`);
			expect(res.status, filter).toBe(200);
			expect(
				res.body.pages.map((p: { slug: string }) => p.slug),
				filter,
			).toEqual(expected);
		}
		const words = await search(t, `filter=${encodeURIComponent("farm")}`);
		expect(
			words.body.pages.map((p: { slug: string }) => p.slug).sort(),
		).toEqual(["Gold_farm", "Iron_farm"]);
		const both = await search(
			t,
			`q=Iron&filter=${encodeURIComponent("type:base")}`,
		);
		expect(both.body.pages.map((p: { slug: string }) => p.slug)).toEqual([
			"Iron_farm",
		]);
	});

	test("a bad filter answers 400 with where it goes wrong", async () => {
		const t = await boot();
		const res = await search(t, `filter=${encodeURIComponent("tags:")}`);
		expect(res.status).toBe(400);
		expect(res.body.issues[0]).toMatchObject({ path: ["filter"], at: 5 });
		expect(
			(await search(t, `filter=${encodeURIComponent("(x)")}`)).status,
		).toBe(400);
	});

	test("the tags in use are listed with their counts", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron farm", IRON_FARM);
		await made(t, t.editor, "Gold farm", "---\ntags: Farm\n---\nGold.");
		const res = await call(t, null, "GET", "/api/wiki/tags");
		expect(
			res.body.tags.map((x: { tag: string; count: number }) => [
				x.tag.toLowerCase(),
				x.count,
			]),
		).toEqual([
			["farm", 2],
			["redstone", 1],
		]);
	});

	test("the list is paged with a cursor", async () => {
		const t = await boot();
		await library(t);
		const first = await search(t, "limit=2");
		expect(first.body.pages).toHaveLength(2);
		expect(first.body.next).toBe("2");
		const second = await search(t, "limit=2&cursor=2");
		expect(second.body.pages).toHaveLength(2);
		const last = await search(t, "limit=2&cursor=4");
		expect(last.body).toEqual({
			pages: expect.any(Array),
			next: null,
		});
		expect(last.body.pages).toHaveLength(1);
	});
});

describe("the front page", () => {
	test("anyone may read it; only the owner may set it", async () => {
		const t = await boot();
		await made(t, t.editor, "Main", "Welcome.");
		expect((await call(t, null, "GET", "/api/wiki/home")).body).toEqual({
			slug: null,
			pageId: null,
		});

		expect(
			(await call(t, t.editor, "PUT", "/api/wiki/home", { slug: "Main" }))
				.status,
		).toBe(403);
		expect(
			(await call(t, t.mod, "PUT", "/api/wiki/home", { slug: "Main" })).status,
		).toBe(403);
		expect(
			(await call(t, null, "PUT", "/api/wiki/home", { slug: "Main" })).status,
		).toBe(401);

		const wiki = await scoped(t, "owner", ["wiki"]);
		const noManage = await call(t, wiki, "PUT", "/api/wiki/home", {
			slug: "Main",
		});
		expect(noManage.status).toBe(403);
		expect(noManage.body.error).toContain("manage");

		const set = await call(t, t.owner, "PUT", "/api/wiki/home", {
			slug: "main",
		});
		expect(set.status).toBe(200);
		expect(set.body.slug).toBe("Main");
		expect((await call(t, null, "GET", "/api/wiki/home")).body.slug).toBe(
			"Main",
		);
	});

	test("the front page follows renames and is cleared when its page is deleted", async () => {
		const t = await boot();
		await made(t, t.editor, "Main", "Welcome.");
		await call(t, t.owner, "PUT", "/api/wiki/home", { slug: "Main" });

		const rev = (await get(t, "Main")).body.revisionId;
		await save(t, t.editor, "Main", rev, "Start", "Welcome.");
		expect((await call(t, null, "GET", "/api/wiki/home")).body.slug).toBe(
			"Start",
		);

		await remove(t, t.editor, "Start");
		expect((await call(t, null, "GET", "/api/wiki/home")).body).toEqual({
			slug: null,
			pageId: null,
		});
	});

	test("an unknown page is refused, and null clears the setting", async () => {
		const t = await boot();
		await made(t, t.editor, "Main");
		const unknown = await call(t, t.owner, "PUT", "/api/wiki/home", {
			slug: "Nowhere",
		});
		expect(unknown.status).toBe(404);
		await made(t, t.editor, "Gone");
		await remove(t, t.editor, "Gone");
		const deleted = await call(t, t.owner, "PUT", "/api/wiki/home", {
			slug: "Gone",
		});
		expect(deleted.status).toBe(404);
		await call(t, t.owner, "PUT", "/api/wiki/home", { slug: "Main" });
		const cleared = await call(t, t.owner, "PUT", "/api/wiki/home", {
			slug: null,
		});
		expect(cleared.body).toEqual({ slug: null, pageId: null });
	});

	test("a token with the manage scope may set it", async () => {
		const t = await boot();
		await made(t, t.editor, "Main");
		const manage = await scoped(t, "owner", ["manage"]);
		const res = await call(t, manage, "PUT", "/api/wiki/home", {
			slug: "Main",
		});
		expect(res.status).toBe(200);
	});
});

describe("maintenance mode and the write limit", () => {
	test("the wiki is read-only in maintenance, except for owners and reads", async () => {
		const t = await boot();
		const rev = await made(t, t.editor, "Main", "Welcome.");
		expect(
			(await call(t, t.owner, "PATCH", "/api/map", { maintenance: true }))
				.status,
		).toBe(200);

		for (const user of [t.editor, t.mod]) {
			const res = await create(t, user, "Other");
			expect(res.status).toBe(503);
			expect(res.body.reason).toBe("maintenance");
		}
		expect(
			(await save(t, t.editor, "Main", rev, "Main", "Changed.")).status,
		).toBe(503);
		expect((await remove(t, t.mod, "Main")).status).toBe(503);
		expect((await restore(t, t.mod, "Main")).status).toBe(503);

		const read = await get(t, "Main", t.editor);
		expect(read.status).toBe(200);
		expect(read.body).toMatchObject({ canEdit: false, canDelete: false });
		expect((await search(t, "q=Main")).status).toBe(200);
		expect(
			(await call(t, null, "POST", "/api/wiki/resolve", { slugs: ["Main"] }))
				.status,
		).toBe(200);

		const owned = await create(t, t.owner, "Other");
		expect(owned.status).toBe(201);
	});

	test("writes are limited per user", async () => {
		const t = await boot();
		const statuses: number[] = [];
		for (let i = 0; i < 130; i++) {
			const res = await call(t, t.editor, "PUT", "/api/wiki/pages/Nope", {
				baseRevisionId: 1,
				title: "Nope",
				body: "",
				comment: "",
			});
			statuses.push(res.status);
		}
		expect(statuses[0]).toBe(404);
		expect(statuses).toContain(429);
		expect(statuses.indexOf(429)).toBeGreaterThan(100);
	});
});

describe("live updates", () => {
	async function openStream(t: App, topics: string) {
		const res = await t.app.request(`/api/events?topics=${topics}`);
		const reader = (res.body as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		let buf = "";
		const envelopes: Envelope[] = [];
		const data = (e: Envelope | undefined) =>
			e && "data" in e ? (e.data as Events["wiki"]) : undefined;
		void (async () => {
			for (;;) {
				const { value, done } = await reader.read().catch(() => ({
					value: undefined,
					done: true,
				}));
				if (done || !value) return;
				buf += decoder.decode(value, { stream: true });
				const blocks = buf.split("\n\n");
				buf = blocks.pop() ?? "";
				for (const block of blocks) {
					const line = block.split("\n").find((l) => l.startsWith("data:"));
					if (line) envelopes.push(JSON.parse(line.slice(5)) as Envelope);
				}
			}
		})();
		const until = async (count: number) => {
			for (let i = 0; i < 200 && envelopes.length < count; i++)
				await new Promise((r) => setTimeout(r, 10));
			return envelopes;
		};
		return { until, data, close: () => reader.cancel().catch(() => {}) };
	}

	test("page changes are announced on the wiki topic", async () => {
		const t = await boot();
		const stream = await openStream(t, "wiki");
		const [snapshot] = await stream.until(1);
		expect(snapshot).toMatchObject({ topic: "wiki", snapshot: true });
		expect(stream.data(snapshot)).toMatchObject({
			kind: "none",
			revisionId: null,
		});

		const rev1 = await made(t, t.editor, "Iron farm", "One.");
		const [, created] = await stream.until(2);
		expect(stream.data(created)).toMatchObject({
			kind: "page",
			slug: "Iron_farm",
			previousSlug: null,
			deleted: false,
			revisionId: rev1,
		});

		await save(t, t.editor, "Iron farm", rev1, "Iron mine", "One.");
		const [, , renamed] = await stream.until(3);
		expect(stream.data(renamed)).toMatchObject({
			kind: "page",
			slug: "Iron_mine",
			previousSlug: "Iron_farm",
		});
		await stream.close();
	});

	test("the wiki topic is documented", async () => {
		const t = await boot();
		const doc = await call(t, null, "GET", "/api/asyncapi.json");
		expect(JSON.stringify(doc.body)).toContain("A wiki page changed.");
	});
});

describe("accounts and the index", () => {
	test("deleting an account keeps its pages under the placeholder user", async () => {
		const t = await boot();
		await made(t, t.editor, "Iron farm", "One.");
		expect(deleteAccount(t.db, "editor")).toBe("deleted");
		const got = await get(t, "Iron farm");
		expect(got.status).toBe(200);
		expect(got.body.createdBy).not.toBe("editor");
		expect(got.body.author.id).not.toBe("editor");
	});

	test("rebuildPageIndex makes the derived tables again from the revisions", async () => {
		const t = await boot();
		const rev1 = await made(t, t.editor, "Iron farm", IRON_FARM);
		await made(t, t.other, "Redstone clock", "Timing.");
		const rev2 = (
			await save(t, t.editor, "Iron farm", rev1, "Iron mine", IRON_FARM)
		).body.revisionId;
		await save(
			t,
			t.editor,
			"Iron mine",
			rev2,
			"Gold mine",
			"Changed [[Nowhere]].",
		);
		await remove(t, t.other, "Redstone clock");
		await made(t, t.other, "Iron farm", "New.");

		const before = derived(t.db);
		expect(before.current.length).toBe(3);
		expect(before.redirects.length).toBe(1);

		t.db.run(sql`DELETE FROM page_current`);
		t.db.run(sql`DELETE FROM page_links`);
		t.db.run(sql`DELETE FROM page_properties`);
		t.db.run(sql`DELETE FROM page_redirects`);
		t.db.run(sql`DELETE FROM page_search`);
		expect(derived(t.db).current).toEqual([]);

		rebuildPageIndex(t.db);
		expect(derived(t.db)).toEqual(before);
		expect((await get(t, "Iron mine")).body.redirectedFrom).toBe("Iron_mine");
	});
});

function derived(db: Db) {
	return {
		current: db.select().from(pageCurrent).orderBy(pageCurrent.pageId).all(),
		links: db
			.select()
			.from(pageLinks)
			.orderBy(pageLinks.fromPageId, pageLinks.toSlugKey)
			.all(),
		properties: db
			.select()
			.from(pageProperties)
			.orderBy(
				pageProperties.pageId,
				pageProperties.key,
				pageProperties.valueKey,
			)
			.all(),
		redirects: db
			.select()
			.from(pageRedirects)
			.orderBy(pageRedirects.slugKey)
			.all(),
		search: db.all(
			sql`SELECT rowid, title, text FROM page_search ORDER BY rowid`,
		),
	};
}
