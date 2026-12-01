import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApiToken } from "../src/auth/tokens";
import { layerMembers, layers, mapInfo, players } from "../src/db/schema";
import { linkedSubjects } from "../src/pageLinks";
import { loadOverlayLayers } from "../src/previewFeatures";
import {
	type Auth,
	bootTiles,
	call,
	cleanupTempDirs,
	makeUser,
} from "./helpers";

afterAll(cleanupTempDirs);

const BODY = `---
tags: farm
---
An iron farm for the village.

## Layout

It has a clock.
`;

async function boot() {
	const t = await bootTiles();
	const other = await makeUser(t.db, "other");
	const reader = await makeUser(t.db, "reader");
	return { ...t, other, reader };
}
type App = Awaited<ReturnType<typeof boot>>;

async function makePage(t: App, title: string, body = BODY) {
	const res = await call(t, t.editor, "POST", "/api/wiki/pages", {
		title,
		body,
	});
	expect(res.status).toBe(201);
	return {
		id: res.body.id as number,
		revisionId: res.body.revisionId as number,
	};
}

async function makeLayer(t: App, user: Auth, name: string, extra: object = {}) {
	const res = await call(t, user, "POST", "/api/layers", {
		dimension: "overworld",
		name,
		color: "red",
		...extra,
	});
	expect(res.status).toBe(201);
	return res.body.layer.id as number;
}

const pin = (extra: object = {}) => ({
	type: "pin",
	name: "Farm",
	geometry: [10, 20],
	...extra,
});

async function addFeature(t: App, user: Auth, layer: number, extra = {}) {
	const res = await call(
		t,
		user,
		"POST",
		`/api/layers/${layer}/features`,
		pin(extra),
	);
	expect(res.status).toBe(201);
	return res.body.feature as {
		id: number;
		layerId: number;
		revisionId: number;
		popup: string;
		page: unknown;
	};
}

const linkTo = (t: App, user: Auth, featureId: number, page: unknown) =>
	call(t, user, "PATCH", `/api/features/${featureId}`, { page });

/** The feature as the layers endpoint shows it to `user`. */
async function listedFeature(t: App, user: Auth, featureId: number) {
	const res = await call(t, user, "GET", "/api/layers");
	for (const l of res.body.layers)
		for (const f of l.features) if (f.id === featureId) return f;
	return undefined;
}

describe("feature page links", () => {
	test("a link by title names the page, with the summary of the page", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { popup: "" });

		const res = await linkTo(t, t.editor, f.id, { slug: "Iron farm" });
		expect(res.status).toBe(200);
		expect(res.body.feature.pageId).toBe(page.id);
		expect(res.body.feature.pageSection).toBeNull();
		expect(res.body.feature.page).toEqual({
			id: page.id,
			slug: "Iron_farm",
			title: "Iron farm",
			section: null,
			summary: "An iron farm for the village.",
			deleted: false,
		});
		expect((await listedFeature(t, null, f.id)).page).toEqual(
			res.body.feature.page,
		);
	});

	test("a section shows its own summary; a section that is gone falls back to the page", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer);

		const res = await linkTo(t, t.editor, f.id, {
			slug: "Iron_farm",
			section: "layout",
		});
		expect(res.status).toBe(200);
		expect(res.body.feature.page).toMatchObject({
			id: page.id,
			section: "layout",
			summary: "It has a clock.",
		});
		expect(res.body.feature.pageSection).toBe("layout");

		const gone = await linkTo(t, t.editor, f.id, {
			slug: "Iron_farm",
			section: "Removed",
		});
		expect(gone.status).toBe(200);
		expect(gone.body.feature.pageSection).toBe("Removed");
		expect(gone.body.feature.page).toMatchObject({
			section: null,
			summary: "An iron farm for the village.",
		});
	});

	test("a link clears the popup text; a popup and a link together are refused", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { popup: "Hello" });

		const linked = await linkTo(t, t.editor, f.id, { slug: "Iron farm" });
		expect(linked.status).toBe(200);
		expect(linked.body.feature.popup).toBe("");

		const both = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${layer}/features`,
			{
				...pin(),
				popup: "Hello",
				page: { slug: "Iron farm", section: null },
			},
		);
		expect(both.status).toBe(400);
		expect(both.body.issues).toEqual([
			expect.objectContaining({ path: ["page"] }),
		]);

		const clash = await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			popup: "Hello again",
		});
		expect(clash.status).toBe(400);
		expect(clash.body.error).toBe("invalid feature");

		const removed = await linkTo(t, t.editor, f.id, null);
		expect(removed.status).toBe(200);
		expect(removed.body.feature.page).toBeNull();
		const text = await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			popup: "Hello again",
		});
		expect(text.status).toBe(200);
		expect(text.body.feature.popup).toBe("Hello again");
	});

	test("a page that does not exist is refused, and so is a deleted one", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer);

		const missing = await linkTo(t, t.editor, f.id, { slug: "Nowhere" });
		expect(missing.status).toBe(400);
		expect(missing.body.issues).toEqual([
			{ path: ["page", "slug"], message: "There is no page “Nowhere”." },
		]);

		const created = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${layer}/features`,
			{
				...pin(),
				page: { slug: "Nowhere", section: null },
			},
		);
		expect(created.status).toBe(400);
		expect(created.body.issues[0].path).toEqual(["page", "slug"]);

		await makePage(t, "Gone");
		await call(t, t.editor, "DELETE", "/api/wiki/pages/Gone", {});
		expect((await linkTo(t, t.editor, f.id, { slug: "Gone" })).status).toBe(
			400,
		);
	});

	test("a deleted page stays linked, marked deleted with no summary, and the summary returns when it is restored", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer);
		await linkTo(t, t.editor, f.id, { slug: "Iron farm" });

		await call(t, t.editor, "DELETE", "/api/wiki/pages/Iron_farm", {});
		expect((await listedFeature(t, null, f.id)).page).toEqual({
			id: page.id,
			slug: "Iron_farm",
			title: "Iron farm",
			section: null,
			summary: "",
			deleted: true,
		});

		const back = await call(
			t,
			t.editor,
			"POST",
			"/api/wiki/pages/Iron_farm/restore",
			{},
		);
		expect(back.status).toBe(200);
		expect((await listedFeature(t, null, f.id)).page).toMatchObject({
			id: page.id,
			slug: "Iron_farm",
			summary: "An iron farm for the village.",
			deleted: false,
		});
	});

	test("a rename keeps the link, and an old name still names the page", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer);
		await linkTo(t, t.editor, f.id, { slug: "Iron farm" });

		const renamed = await call(
			t,
			t.editor,
			"PUT",
			"/api/wiki/pages/Iron_farm",
			{
				baseRevisionId: page.revisionId,
				title: "Iron mine",
				body: BODY,
			},
		);
		expect(renamed.status).toBe(200);
		expect((await listedFeature(t, null, f.id)).page).toMatchObject({
			id: page.id,
			slug: "Iron_mine",
			title: "Iron mine",
		});

		const old = await linkTo(t, t.editor, f.id, { slug: "Iron farm" });
		expect(old.status).toBe(200);
		expect(old.body.feature.pageId).toBe(page.id);
	});

	test("the link is versioned: the history has it, and restoring an old version brings it back", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer);
		const linked = await linkTo(t, t.editor, f.id, { slug: "Iron farm" });
		const unlinked = await linkTo(t, t.editor, f.id, null);
		expect(unlinked.body.feature.page).toBeNull();

		const history = await call(t, null, "GET", `/api/features/${f.id}/history`);
		const entries = history.body.history as {
			revisionId: number;
			pageId: number | null;
		}[];
		expect(
			entries.find((e) => e.revisionId === linked.body.feature.revisionId),
		).toMatchObject({ pageId: page.id });

		const restored = await call(
			t,
			t.mod,
			"POST",
			`/api/features/${f.id}/restore/${linked.body.feature.revisionId}`,
		);
		expect(restored.status).toBe(201);
		expect(restored.body.feature.page).toMatchObject({ id: page.id });
	});

	test("who may edit the feature may link it; a layer viewer may not", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.other, "Public");
		const f = await addFeature(t, t.other, layer);
		expect(
			(await linkTo(t, t.editor, f.id, { slug: "Iron farm" })).status,
		).toBe(200);

		const secret = await makeLayer(t, t.other, "Secret", {
			visibility: "private",
		});
		const hidden = await addFeature(t, t.other, secret);
		expect(
			(await linkTo(t, t.editor, hidden.id, { slug: "Iron farm" })).status,
		).toBe(404);
		t.db
			.insert(layerMembers)
			.values({ layerId: secret, userId: "reader", role: "viewer" })
			.run();
		expect(
			(await linkTo(t, t.reader, hidden.id, { slug: "Iron farm" })).status,
		).toBe(403);
		expect((await linkTo(t, null, hidden.id, null)).status).toBe(401);
	});
});

describe("creating a page from a feature", () => {
	test("makes the page from the popup text, links the feature and clears the popup", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, {
			name: "Iron farm",
			popup: "Makes iron.",
		});

		const res = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${f.id}/page`,
			{},
		);
		expect(res.status).toBe(201);
		expect(res.body.feature.popup).toBe("");
		expect(res.body.feature.page).toMatchObject({
			slug: "Iron_farm",
			title: "Iron farm",
			section: null,
			summary: "Makes iron.",
		});
		const page = await call(t, null, "GET", "/api/wiki/pages/Iron_farm");
		expect(page.body.body).toBe("Makes iron.");
		expect(page.body.createdBy).toBe("editor");
	});

	test("a title can be given; a taken title is 409 with the page that has it", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { name: "Mine" });

		const taken = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${f.id}/page`,
			{
				title: "iron_farm",
			},
		);
		expect(taken.status).toBe(409);
		expect(taken.body).toMatchObject({
			reason: "title_taken",
			slug: "Iron_farm",
		});
		expect((await listedFeature(t, null, f.id)).page).toBeNull();

		const named = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${f.id}/page`,
			{
				title: "Mine",
			},
		);
		expect(named.status).toBe(201);
		expect(named.body.feature.page.slug).toBe("Mine");
	});

	test("a feature that links to a page already is 409, and a bad title is 400", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const linked = await addFeature(t, t.editor, layer, { name: "Farm" });
		await linkTo(t, t.editor, linked.id, { slug: "Iron farm" });
		const again = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${linked.id}/page`,
			{},
		);
		expect(again.status).toBe(409);
		expect(again.body.reason).toBe("linked");

		const plain = await addFeature(t, t.editor, layer, { name: "A|B" });
		const bad = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${plain.id}/page`,
			{},
		);
		expect(bad.status).toBe(400);
		expect(bad.body.issues[0].path).toEqual(["title"]);
		const ok = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${plain.id}/page`,
			{
				title: "Plain",
			},
		);
		expect(ok.status).toBe(201);
	});

	test("permissions: login, editing the feature, creating pages, token scopes and maintenance", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { name: "Farm" });
		const url = `/api/features/${f.id}/page`;

		expect((await call(t, null, "POST", url, {})).status).toBe(401);
		// Someone who may see a private layer but not edit it.
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const hidden = await addFeature(t, t.editor, secret, { name: "Hidden" });
		t.db
			.insert(layerMembers)
			.values({ layerId: secret, userId: "reader", role: "viewer" })
			.run();
		expect(
			(await call(t, t.reader, "POST", `/api/features/${hidden.id}/page`, {}))
				.status,
		).toBe(403);
		expect(
			(await call(t, t.other, "POST", `/api/features/${hidden.id}/page`, {}))
				.status,
		).toBe(404);

		const { token: features } = await createApiToken(
			t.db,
			"editor",
			"f",
			null,
			["read", "features"],
		);
		const noWiki = await call(
			t,
			{ auth: { Authorization: `Bearer ${features}` } },
			"POST",
			url,
			{},
		);
		expect(noWiki.status).toBe(403);
		expect(noWiki.body.error).toBe('this token lacks the "wiki" scope');

		const { token: both } = await createApiToken(t.db, "editor", "b", null, [
			"read",
			"features",
			"wiki",
		]);
		expect(
			(
				await call(
					t,
					{ auth: { Authorization: `Bearer ${both}` } },
					"POST",
					url,
					{},
				)
			).status,
		).toBe(201);

		t.db.update(mapInfo).set({ maintenance: true }).run();
		const frozen = await call(
			t,
			t.editor,
			"POST",
			`/api/features/${f.id}/page`,
			{},
		);
		expect(frozen.status).toBe(503);
		expect(frozen.body.reason).toBe("maintenance");
	});
});

describe("layer and player links", () => {
	test("a layer links to a page and shows it in its responses", async () => {
		const t = await boot();
		const page = await makePage(t, "Bases");
		const layer = await makeLayer(t, t.editor, "Bases");

		const res = await call(t, t.editor, "PATCH", `/api/layers/${layer}`, {
			page: { slug: "Bases", section: "layout" },
		});
		expect(res.status).toBe(200);
		expect(res.body.layer.page).toMatchObject({
			id: page.id,
			section: "layout",
			summary: "It has a clock.",
		});

		const list = await call(t, null, "GET", "/api/layers");
		expect(
			list.body.layers.find((l: { id: number }) => l.id === layer).page,
		).toMatchObject({ id: page.id, slug: "Bases" });

		const cleared = await call(t, t.editor, "PATCH", `/api/layers/${layer}`, {
			page: null,
		});
		expect(cleared.body.layer.page).toBeNull();

		const missing = await call(t, t.editor, "PATCH", `/api/layers/${layer}`, {
			page: { slug: "Nowhere" },
		});
		expect(missing.status).toBe(400);
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		t.db
			.insert(layerMembers)
			.values({ layerId: secret, userId: "reader", role: "viewer" })
			.run();
		expect(
			(
				await call(t, t.reader, "PATCH", `/api/layers/${secret}`, {
					page: null,
				})
			).status,
		).toBe(403);
		expect(
			(await call(t, t.other, "PATCH", `/api/layers/${secret}`, { page: null }))
				.status,
		).toBe(404);
	});

	test("a player links to a page, and their page shows on the player", async () => {
		const t = await boot();
		const page = await makePage(t, "Steve");
		const id = Number(
			t.db
				.insert(players)
				.values({ uuid: "8667ba71-b85a-4004-af54-457a9734eed7", name: "Steve" })
				.returning({ id: players.id })
				.get().id,
		);

		const res = await call(t, t.editor, "PATCH", `/api/players/${id}`, {
			page: { slug: "Steve", section: "layout" },
		});
		expect(res.status).toBe(200);
		expect(res.body.player.page).toMatchObject({
			id: page.id,
			section: "layout",
			summary: "It has a clock.",
		});

		const got = await call(t, null, "GET", `/api/players/${id}`);
		expect(got.body.player.page).toMatchObject({ id: page.id, slug: "Steve" });

		expect(
			(await call(t, t.editor, "PATCH", `/api/players/${id}`, { page: null }))
				.body.player.page,
		).toBeNull();
		expect(
			(
				await call(t, t.editor, "PATCH", `/api/players/${id}`, {
					page: { slug: "Nowhere" },
				})
			).status,
		).toBe(400);
		expect(
			(await call(t, t.editor, "PATCH", "/api/players/999", { page: null }))
				.status,
		).toBe(404);
		expect(
			(await call(t, t.reader, "PATCH", `/api/players/${id}`, { page: null }))
				.status,
		).toBe(200);
		expect(
			(await call(t, null, "PATCH", `/api/players/${id}`, { page: null }))
				.status,
		).toBe(401);
	});

	test("a token needs the features scope to link a player", async () => {
		const t = await boot();
		await makePage(t, "Steve");
		const id = t.db
			.insert(players)
			.values({ uuid: "8667ba71-b85a-4004-af54-457a9734eed8", name: "Steve" })
			.returning({ id: players.id })
			.get().id;
		const { token } = await createApiToken(t.db, "editor", "w", null, ["wiki"]);
		const denied = await call(
			t,
			{ auth: { Authorization: `Bearer ${token}` } },
			"PATCH",
			`/api/players/${id}`,
			{ page: { slug: "Steve" } },
		);
		expect(denied.status).toBe(403);
		expect(denied.body.error).toBe('this token lacks the "features" scope');
	});
});

describe("export and import keep links by slug", () => {
	test("an exported feature names its page; importing it links to the page", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { name: "Farm" });
		await linkTo(t, t.editor, f.id, { slug: "Iron farm", section: "layout" });
		await addFeature(t, t.editor, layer, { name: "Plain" });

		const exported = await call(
			t,
			t.editor,
			"GET",
			`/api/layers/${layer}/export`,
		);
		const [linkedItem, plain] = exported.body as Record<string, unknown>[];
		expect(linkedItem?.page).toEqual({ slug: "Iron_farm", section: "layout" });
		expect(linkedItem?.popup).toBe("");
		expect(plain).not.toHaveProperty("page");

		const other = await makeLayer(t, t.editor, "Copy");
		const imported = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${other}/import`,
			exported.body,
		);
		expect(imported.status).toBe(201);
		const copied = await call(t, null, "GET", "/api/layers");
		const copy = copied.body.layers.find((l: { id: number }) => l.id === other);
		expect(copy.features[0].page).toMatchObject({
			slug: "Iron_farm",
			section: "layout",
		});
	});

	test("an import of a link to a page that is not there is refused", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const res = await call(t, t.editor, "POST", `/api/layers/${layer}/import`, [
			pin({ name: "ok" }),
			pin({ name: "bad", page: { slug: "Nowhere", section: null } }),
		]);
		expect(res.status).toBe(400);
		expect(res.body.issues).toEqual([
			{ path: [1, "page", "slug"], message: "There is no page “Nowhere”." },
		]);
		const list = await call(t, null, "GET", "/api/layers");
		expect(
			list.body.layers.find((l: { id: number }) => l.id === layer).features,
		).toEqual([]);
	});
});

describe("linked subjects", () => {
	test("lists the features, layers and players that link to a page, with their sections", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addFeature(t, t.editor, layer, { name: "Farm" });
		await linkTo(t, t.editor, f.id, { slug: "Iron farm", section: "layout" });
		await call(t, t.editor, "PATCH", `/api/layers/${layer}`, {
			page: { slug: "Iron farm" },
		});
		const playerId = t.db
			.insert(players)
			.values({ uuid: "8667ba71-b85a-4004-af54-457a9734eed9", name: "Alex" })
			.returning({ id: players.id })
			.get().id;
		await call(t, t.editor, "PATCH", `/api/players/${playerId}`, {
			page: { slug: "Iron farm" },
		});

		const got = linkedSubjects(t.db, { user: null, role: "viewer" }, page.id);
		expect(got.features.map((x) => [x.id, x.section, x.dimension])).toEqual([
			[f.id, "layout", "overworld"],
		]);
		expect(got.layers).toEqual([
			expect.objectContaining({ id: layer, name: "Bases", section: null }),
		]);
		expect(got.players).toEqual([
			{
				id: playerId,
				uuid: "8667ba71-b85a-4004-af54-457a9734eed9",
				name: "Alex",
				section: null,
			},
		]);
	});

	test("a feature in a private layer is only listed to those who may see that layer", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const hidden = await addFeature(t, t.editor, secret, { name: "Hidden" });
		await linkTo(t, t.editor, hidden.id, { slug: "Iron farm" });
		const privateLayer = await makeLayer(t, t.editor, "Vault", {
			visibility: "private",
		});
		await call(t, t.editor, "PATCH", `/api/layers/${privateLayer}`, {
			page: { slug: "Iron farm" },
		});

		const anon = linkedSubjects(t.db, { user: null, role: "viewer" }, page.id);
		expect(anon).toEqual({ features: [], layers: [], players: [] });

		const reader = { id: "reader" };
		expect(
			linkedSubjects(t.db, { user: reader, role: "editor" }, page.id).features,
		).toEqual([]);
		t.db
			.insert(layerMembers)
			.values({ layerId: secret, userId: "reader", role: "viewer" })
			.run();
		const member = linkedSubjects(
			t.db,
			{ user: reader, role: "editor" },
			page.id,
		);
		expect(member.features.map((x) => x.id)).toEqual([hidden.id]);
		expect(member.layers).toEqual([]);

		const creator = linkedSubjects(
			t.db,
			{ user: { id: "editor" }, role: "editor" },
			page.id,
		);
		expect(creator.features.map((x) => x.id)).toEqual([hidden.id]);
		expect(creator.layers.map((x) => x.name)).toEqual(["Vault"]);

		const mod = linkedSubjects(
			t.db,
			{ user: { id: "mod" }, role: "moderator" },
			page.id,
		);
		expect(mod.features.map((x) => x.id)).toEqual([hidden.id]);
		expect(mod.layers.map((x) => x.name)).toEqual(["Vault"]);
	});

	test("a feature shown in a public layer is listed even when its home is private", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const open = await makeLayer(t, t.editor, "Open");
		const f = await addFeature(t, t.editor, secret, { alsoIn: [open] });
		await linkTo(t, t.editor, f.id, { slug: "Iron farm" });

		const got = linkedSubjects(t.db, { user: null, role: "viewer" }, page.id);
		expect(got.features.map((x) => x.id)).toEqual([f.id]);
	});

	test("only the latest revision counts, and deleted features and pages do not", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const a = await addFeature(t, t.editor, layer, { name: "A" });
		const b = await addFeature(t, t.editor, layer, { name: "B" });
		await linkTo(t, t.editor, a.id, { slug: "Iron farm" });
		await linkTo(t, t.editor, b.id, { slug: "Iron farm" });
		await linkTo(t, t.editor, a.id, null);
		await call(t, t.editor, "DELETE", `/api/features/${b.id}`);

		const viewer = { user: null, role: "viewer" } as const;
		expect(linkedSubjects(t.db, viewer, page.id).features).toEqual([]);

		await linkTo(t, t.editor, a.id, { slug: "Iron farm" });
		expect(
			linkedSubjects(t.db, viewer, page.id).features.map((x) => x.id),
		).toEqual([a.id]);

		await call(t, t.editor, "DELETE", "/api/wiki/pages/Iron_farm", {});
		expect(linkedSubjects(t.db, viewer, page.id)).toEqual({
			features: [],
			layers: [],
			players: [],
		});
	});
});

describe("filter terms on the map overlay", () => {
	test("within, page and has:page pick the features in the overlay", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const area = await makeLayer(t, t.editor, "Area");
		const bases = await makeLayer(t, t.editor, "Bases");
		const corners = [
			[0, 0],
			[30, 0],
			[30, 30],
			[0, 30],
		];
		const box = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${area}/features`,
			{
				type: "polygon",
				name: "Box",
				geometry: corners,
			},
		);
		const inside = await addFeature(t, t.editor, bases, {
			name: "In",
			geometry: [5, 5],
		});
		const outside = await addFeature(t, t.editor, bases, {
			name: "Out",
			geometry: [90, 5],
		});
		await linkTo(t, t.editor, inside.id, { slug: "Iron farm" });

		const dim = t.db
			.select({ id: layers.dimensionId })
			.from(layers)
			.where(eq(layers.id, area))
			.get()?.id as number;
		const ids = (filter: string) =>
			loadOverlayLayers(t.db, dim, null, null, filter)
				.flatMap((l) => l.features.map((f) => f.id))
				.sort((a, b) => a - b);

		expect(ids(`within:${box.body.feature.id}`)).toEqual([inside.id]);
		expect(ids("has:page")).toEqual([inside.id]);
		expect(ids('page:"Iron farm"')).toEqual([inside.id]);
		expect(ids("-has:page")).toEqual(
			[box.body.feature.id, outside.id].sort((a, b) => a - b),
		);
	});
});

describe("moderators", () => {
	test("may link features in a private layer they did not make", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const f = await addFeature(t, t.editor, secret);
		expect((await linkTo(t, t.mod, f.id, { slug: "Iron farm" })).status).toBe(
			200,
		);
	});
});
