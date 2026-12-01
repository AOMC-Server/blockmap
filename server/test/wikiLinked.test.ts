import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApiToken } from "../src/auth/tokens";
import { dimensions, players } from "../src/db/schema";
import { linkedSubjects } from "../src/pageLinks";
import {
	type Auth,
	bootTiles,
	call,
	cleanupTempDirs,
	makeUser,
	openEvents,
} from "./helpers";

afterAll(cleanupTempDirs);

const BODY = `An iron farm for the village.

## Layout

It has a clock.
`;

async function boot() {
	const t = await bootTiles();
	const other = await makeUser(t.db, "other");
	return { ...t, other };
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

const dimensionId = (t: App) =>
	t.db
		.select({ id: dimensions.id })
		.from(dimensions)
		.where(eq(dimensions.slug, "overworld"))
		.get()?.id as number;

async function addPin(t: App, user: Auth, layer: number, extra: object = {}) {
	const res = await call(t, user, "POST", `/api/layers/${layer}/features`, {
		type: "pin",
		name: "Farm",
		geometry: [10, 20],
		...extra,
	});
	expect(res.status).toBe(201);
	return res.body.feature as { id: number };
}

const linked = (t: App, user: Auth, slug: string) =>
	call(t, user, "GET", `/api/wiki/pages/${slug}/linked`);

describe("what links to a page", () => {
	test("lists the features, layers and players that link to it, with sections", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addPin(t, t.editor, layer, { name: "Farm" });
		await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			page: { slug: "Iron farm", section: "layout" },
		});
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

		const res = await linked(t, null, "Iron_farm");
		expect(res.status).toBe(200);
		expect(Object.keys(res.body).sort()).toEqual([
			"features",
			"layers",
			"players",
		]);
		expect(res.body.features).toEqual([
			expect.objectContaining({
				id: f.id,
				name: "Farm",
				dimension: "overworld",
				section: "layout",
				pageId: page.id,
				pageSection: "layout",
				page: {
					id: page.id,
					slug: "Iron_farm",
					title: "Iron farm",
					section: "layout",
					summary: "It has a clock.",
					deleted: false,
				},
			}),
		]);
		expect(res.body.layers).toEqual([
			expect.objectContaining({
				id: layer,
				dimension: "overworld",
				name: "Bases",
				visibility: "public",
				section: null,
			}),
		]);
		expect(res.body.players).toEqual([
			{
				id: playerId,
				uuid: "8667ba71-b85a-4004-af54-457a9734eed9",
				name: "Alex",
				section: null,
			},
		]);
	});

	test("follows an old name, and a deleted page has no links", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const f = await addPin(t, t.editor, layer);
		await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			page: { slug: "Iron farm" },
		});
		await call(t, t.editor, "PUT", "/api/wiki/pages/Iron_farm", {
			baseRevisionId: (await call(t, null, "GET", "/api/wiki/pages/Iron_farm"))
				.body.revisionId,
			title: "Iron mine",
			body: BODY,
		});

		const old = await linked(t, null, "Iron_farm");
		expect(old.status).toBe(200);
		expect(old.body.features.map((x: { id: number }) => x.id)).toEqual([f.id]);
		expect(old.body.features[0].page.slug).toBe("Iron_mine");

		await call(t, t.editor, "DELETE", "/api/wiki/pages/Iron_mine", {});
		expect(await linked(t, null, "Iron_mine")).toMatchObject({
			status: 200,
			body: { features: [], layers: [], players: [] },
		});
	});

	test("an unknown slug answers 404", async () => {
		const t = await boot();
		expect(await linked(t, null, "Nowhere")).toMatchObject({
			status: 404,
			body: { error: "not found" },
		});
	});

	test("private layers and the features in them stay hidden from those who may not see them", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const hidden = await addPin(t, t.editor, secret, { name: "Hidden" });
		await call(t, t.editor, "PATCH", `/api/features/${hidden.id}`, {
			page: { slug: "Iron farm" },
		});
		const vault = await makeLayer(t, t.editor, "Vault", {
			visibility: "private",
		});
		await call(t, t.editor, "PATCH", `/api/layers/${vault}`, {
			page: { slug: "Iron farm" },
		});

		const anon = await linked(t, null, "Iron_farm");
		expect(anon.body).toEqual({ features: [], layers: [], players: [] });
		expect(JSON.stringify(anon.body)).not.toContain("Secret");
		expect(JSON.stringify(anon.body)).not.toContain("Vault");

		const token = await createApiToken(t.db, "other", "read", null, ["read"]);
		const scoped = await linked(
			t,
			{ auth: { Authorization: `Bearer ${token.token}` } },
			"Iron_farm",
		);
		expect(scoped.body).toEqual({ features: [], layers: [], players: [] });

		const creator = await linked(t, t.editor, "Iron_farm");
		expect(creator.body.features.map((x: { name: string }) => x.name)).toEqual([
			"Hidden",
		]);
		expect(creator.body.layers.map((x: { name: string }) => x.name)).toEqual([
			"Vault",
		]);

		const mod = await linked(t, t.mod, "Iron_farm");
		expect(mod.body.features).toHaveLength(1);
		expect(mod.body.layers).toHaveLength(1);
	});

	test("a member of a private layer sees its features, but not the layer", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const hidden = await addPin(t, t.editor, secret, { name: "Hidden" });
		await call(t, t.editor, "PATCH", `/api/features/${hidden.id}`, {
			page: { slug: "Iron farm" },
		});
		await call(t, t.editor, "POST", `/api/layers/${secret}/members`, {
			userId: "other",
			role: "viewer",
		});

		const member = await linked(t, t.other, "Iron_farm");
		expect(member.body.features.map((x: { name: string }) => x.name)).toEqual([
			"Hidden",
		]);
		expect(member.body.layers).toEqual([]);
	});
});

/** Lets the stream deliver what was sent before a negative check. */
const settle = () => new Promise((r) => setTimeout(r, 50));

const announced = (
	all: { topic: string; snapshot?: boolean }[],
	topic: string,
) => all.filter((e) => "snapshot" in e && e.topic === topic && !e.snapshot);

describe("live updates for links to a page", () => {
	test("a page change announces the layers of the dimensions whose layers or features link to it", async () => {
		const t = await boot();
		const overworld = t.db
			.select({ id: dimensions.id })
			.from(dimensions)
			.where(eq(dimensions.slug, "overworld"))
			.get()?.id as number;
		await makePage(t, "Iron farm");
		await makePage(t, "Lonely");
		const layer = await makeLayer(t, t.editor, "Bases");
		await call(t, t.editor, "PATCH", `/api/layers/${layer}`, {
			page: { slug: "Iron farm" },
		});
		const feature = await addPin(t, t.editor, layer);
		await call(t, t.editor, "PATCH", `/api/features/${feature.id}`, {
			page: { slug: "Lonely" },
		});

		const stream = await openEvents(t.app, `layers:${overworld},wiki`);
		await stream.until(2);
		const revs = (await call(t, null, "GET", "/api/wiki/pages/Iron_farm")).body;
		await call(t, t.editor, "PUT", "/api/wiki/pages/Iron_farm", {
			baseRevisionId: revs.revisionId,
			title: "Iron farm",
			body: `${BODY}\nMore.\n`,
		});
		const lonely = (await call(t, null, "GET", "/api/wiki/pages/Lonely")).body;
		await call(t, t.editor, "PUT", "/api/wiki/pages/Lonely", {
			baseRevisionId: lonely.revisionId,
			title: "Lonely",
			body: "Changed.",
		});
		await call(t, t.editor, "DELETE", "/api/wiki/pages/Lonely", {});

		// Snapshots (2), then: Iron farm saved (wiki, layers), Lonely saved (wiki, layers), Lonely deleted (wiki, layers).
		const all = await stream.until(8);
		const layersEvents = all.filter(
			(e) =>
				"snapshot" in e && e.topic === `layers:${overworld}` && !e.snapshot,
		);
		expect(layersEvents).toHaveLength(3);
		await stream.close();
	});

	test("a page with no layer or feature linking to it announces no layers", async () => {
		const t = await boot();
		const overworld = t.db
			.select({ id: dimensions.id })
			.from(dimensions)
			.where(eq(dimensions.slug, "overworld"))
			.get()?.id as number;
		await makePage(t, "Nobody");
		const stream = await openEvents(t.app, `layers:${overworld},wiki`);
		await stream.until(2);
		const page = (await call(t, null, "GET", "/api/wiki/pages/Nobody")).body;
		await call(t, t.editor, "PUT", "/api/wiki/pages/Nobody", {
			baseRevisionId: page.revisionId,
			title: "Nobody",
			body: "Changed.",
		});
		const all = await stream.until(3);
		expect(
			all.filter(
				(e) => "snapshot" in e && e.topic.startsWith("layers:") && !e.snapshot,
			),
		).toEqual([]);
		await stream.close();
	});
});

describe("what the public layers topic announces about a page", () => {
	test("a page linked only from private layers announces no layers; the wiki topic still does", async () => {
		const t = await boot();
		const overworld = dimensionId(t);
		await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await call(t, t.editor, "PATCH", `/api/layers/${secret}`, {
			page: { slug: "Iron farm" },
		});
		const hidden = await addPin(t, t.editor, secret, { name: "Hidden" });
		await call(t, t.editor, "PATCH", `/api/features/${hidden.id}`, {
			page: { slug: "Iron farm" },
		});

		const stream = await openEvents(t.app, `layers:${overworld},wiki`);
		await stream.until(2);
		const page = (await call(t, null, "GET", "/api/wiki/pages/Iron_farm")).body;
		await call(t, t.editor, "PUT", "/api/wiki/pages/Iron_farm", {
			baseRevisionId: page.revisionId,
			title: "Iron farm",
			body: `${BODY}\nMore.\n`,
		});
		const all = await stream.until(3);
		await settle();
		expect(announced(all, "wiki")).toHaveLength(1);
		expect(announced(all, `layers:${overworld}`)).toEqual([]);
		await stream.close();
	});

	test("a private feature that is also shown in a public layer announces the layers", async () => {
		const t = await boot();
		const overworld = dimensionId(t);
		await makePage(t, "Iron farm");
		const bases = await makeLayer(t, t.editor, "Bases");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const feature = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${secret}/features`,
			{
				type: "pin",
				name: "Farm",
				geometry: [10, 20],
				alsoIn: [bases],
				page: { slug: "Iron farm" },
			},
		);
		expect(feature.status).toBe(201);

		const stream = await openEvents(t.app, `layers:${overworld},wiki`);
		await stream.until(2);
		const page = (await call(t, null, "GET", "/api/wiki/pages/Iron_farm")).body;
		await call(t, t.editor, "PUT", "/api/wiki/pages/Iron_farm", {
			baseRevisionId: page.revisionId,
			title: "Iron farm",
			body: `${BODY}\nMore.\n`,
		});
		const all = await stream.until(4);
		expect(announced(all, `layers:${overworld}`)).toHaveLength(1);
		await stream.close();
	});
});

describe("what a viewer may see of links to a page", () => {
	test("a feature whose home is private but that is also shown in a public layer lists only the layers the viewer may see", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const bases = await makeLayer(t, t.editor, "Bases");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const home = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${secret}/features`,
			{
				type: "pin",
				name: "Hidden home",
				geometry: [10, 20],
				alsoIn: [bases],
				page: { slug: "Iron farm" },
			},
		);
		const shown = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${bases}/features`,
			{
				type: "pin",
				name: "Shown home",
				geometry: [30, 40],
				alsoIn: [secret],
				page: { slug: "Iron farm" },
			},
		);
		expect(home.status).toBe(201);
		expect(shown.status).toBe(201);

		const anon = await linked(t, null, "Iron_farm");
		expect(anon.body.features).toEqual([
			expect.objectContaining({
				name: "Hidden home",
				layerId: bases,
				alsoIn: [],
				dimension: "overworld",
			}),
			expect.objectContaining({
				name: "Shown home",
				layerId: bases,
				alsoIn: [],
				dimension: "overworld",
			}),
		]);

		const member = await linked(t, t.editor, "Iron_farm");
		expect(member.body.features).toEqual([
			expect.objectContaining({
				name: "Hidden home",
				layerId: secret,
				alsoIn: [bases],
			}),
			expect.objectContaining({
				name: "Shown home",
				layerId: bases,
				alsoIn: [secret],
			}),
		]);
	});

	test("the features directive lists a feature under a layer the viewer may see, and names no hidden one", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const bases = await makeLayer(t, t.editor, "Bases");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await call(t, t.editor, "POST", `/api/layers/${secret}/features`, {
			type: "pin",
			name: "Hidden home",
			geometry: [10, 20],
			alsoIn: [bases],
			page: { slug: "Iron farm" },
		});
		const res = await call(t, null, "POST", "/api/wiki/directive", {
			name: "features",
			attributes: { filter: "has:page", columns: "name,layer" },
		});
		expect(res.status).toBe(200);
		expect(res.body.rows).toEqual([
			expect.objectContaining({
				name: "Hidden home",
				dimension: "overworld",
				layer: expect.objectContaining({ id: bases, name: "Bases" }),
			}),
		]);
		expect(JSON.stringify(res.body)).not.toContain("Secret");
	});
});

describe("reading the links of a page with a cap", () => {
	test("maxFeatures reads only the lowest ids", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		for (const name of ["A", "B", "C"])
			await addPin(t, t.editor, layer, { name, page: { slug: "Iron farm" } });
		const all = linkedSubjects(t.db, { user: null, role: "viewer" }, page.id);
		expect(all.features.map((f) => f.name)).toEqual(["A", "B", "C"]);
		const capped = linkedSubjects(
			t.db,
			{ user: null, role: "viewer" },
			page.id,
			{ maxFeatures: 2 },
		);
		expect(capped.features.map((f) => f.name)).toEqual(["A", "B"]);
	});
});

describe("a deleted page", () => {
	test("a link to it stays, marked deleted, with the page's last title and no summary", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const bases = await makeLayer(t, t.editor, "Bases");
		const f = await addPin(t, t.editor, bases, { name: "Farm" });
		await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			page: { slug: "Iron farm", section: "layout" },
		});
		await call(t, t.editor, "PATCH", `/api/layers/${bases}`, {
			page: { slug: "Iron farm" },
		});
		expect(
			(await call(t, t.editor, "DELETE", "/api/wiki/pages/Iron_farm", {}))
				.status,
		).toBe(200);

		const layers = (await call(t, null, "GET", "/api/layers")).body.layers;
		const view = layers[0].features[0].page;
		expect(view).toEqual({
			id: expect.any(Number),
			slug: "Iron_farm",
			title: "Iron farm",
			section: null,
			summary: "",
			deleted: true,
		});
		expect(layers[0].page).toMatchObject({
			slug: "Iron_farm",
			title: "Iron farm",
			summary: "",
			deleted: true,
		});

		// Nothing on the map or in the directives counts as linked to it.
		expect(await linked(t, null, "Iron_farm")).toMatchObject({
			status: 200,
			body: { features: [], layers: [], players: [] },
		});
		const has = await call(t, null, "POST", "/api/wiki/directive", {
			name: "features",
			attributes: { filter: "has:page" },
		});
		expect(has.body.rows).toEqual([]);
		const named = await call(t, null, "POST", "/api/wiki/directive", {
			name: "features",
			attributes: { filter: 'page:"Iron farm"' },
		});
		expect(named.body.rows).toEqual([]);
		const all = await call(t, null, "POST", "/api/wiki/directive", {
			name: "features",
		});
		expect(all.body.rows[0].page).toMatchObject({ deleted: true, summary: "" });
	});

	test("a feature cannot be saved with the deleted page's link again, but can be saved as it is, and restoring shows the link again", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const bases = await makeLayer(t, t.editor, "Bases");
		const f = await addPin(t, t.editor, bases, { name: "Farm" });
		await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			page: { slug: "Iron farm" },
		});
		await call(t, t.editor, "DELETE", "/api/wiki/pages/Iron_farm", {});

		const again = await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			name: "Renamed",
			page: { slug: "Iron farm" },
		});
		expect(again.status).toBe(400);
		expect(again.body.issues[0].path).toEqual(["page", "slug"]);

		const renamed = await call(t, t.editor, "PATCH", `/api/features/${f.id}`, {
			name: "Renamed",
		});
		expect(renamed.status).toBe(200);
		expect(renamed.body.feature.page).toMatchObject({ deleted: true });

		await call(t, t.editor, "POST", "/api/wiki/pages/Iron_farm/restore", {});
		const layers = (await call(t, null, "GET", "/api/layers")).body.layers;
		expect(layers[0].features[0].page).toMatchObject({
			deleted: false,
			summary: "An iron farm for the village.",
		});
	});
});

describe("players are named by id or UUID", () => {
	test("a player is linked to a page by its UUID, like it is read", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const uuid = "8667ba71-b85a-4004-af54-457a9734eed9";
		const id = t.db
			.insert(players)
			.values({ uuid, name: "Alex" })
			.returning({ id: players.id })
			.get().id;
		const linkedBy = await call(t, t.editor, "PATCH", `/api/players/${uuid}`, {
			page: { slug: "Iron farm" },
		});
		expect(linkedBy.status).toBe(200);
		expect(linkedBy.body.player).toMatchObject({
			id,
			page: { slug: "Iron_farm" },
		});
		expect(
			(await call(t, t.editor, "PATCH", `/api/players/${id}`, { page: null }))
				.body.player.page,
		).toBeNull();
		expect(
			(
				await call(
					t,
					t.editor,
					"PATCH",
					`/api/players/${uuid.replaceAll("-", "")}`,
					{
						page: { slug: "Iron farm" },
					},
				)
			).status,
		).toBe(200);
	});

	test("an unknown UUID is 404", async () => {
		const t = await boot();
		expect(
			(
				await call(
					t,
					t.editor,
					"PATCH",
					"/api/players/8667ba71-b85a-4004-af54-457a9734eed9",
					{ page: null },
				)
			).status,
		).toBe(404);
	});
});
