import { afterAll, describe, expect, test } from "bun:test";
import { createApiToken } from "../src/auth/tokens";
import { mapInfo } from "../src/db/schema";
import { createRateLimiter } from "../src/ratelimit";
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
	return { ...t, other };
}
type App = Awaited<ReturnType<typeof boot>>;

async function makePage(t: App, title: string, body = BODY) {
	const res = await call(t, t.editor, "POST", "/api/wiki/pages", {
		title,
		body,
	});
	expect(res.status).toBe(201);
	return res.body as { id: number; slug: string; revisionId: number };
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
	return res.body.feature as { id: number };
}

const directive = (
	t: { app: App["app"] },
	user: Auth,
	name: string,
	attributes: Record<string, string> = {},
) => call(t, user, "POST", "/api/wiki/directive", { name, attributes });

const features = (t: App, user: Auth, attributes: Record<string, string>) =>
	directive(t, user, "features", attributes);

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("directive requests", () => {
	test("an unknown directive answers 404", async () => {
		const t = await boot();
		expect(await directive(t, null, "nope")).toMatchObject({
			status: 404,
			body: { error: "unknown directive" },
		});
	});

	test("a directive is a read: no login, no wiki scope and maintenance do not stop it", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		expect((await directive(t, null, "pages")).status).toBe(200);

		const reader = await createApiToken(t.db, "other", "read", null, [
			"upload",
		]);
		const res = await directive(
			t,
			{ auth: { Authorization: `Bearer ${reader.token}` } },
			"pages",
		);
		expect(res.status).toBe(200);
		expect(res.body.total).toBe(1);

		t.db.update(mapInfo).set({ maintenance: true }).run();
		expect((await directive(t, t.editor, "pages")).status).toBe(200);
		expect(
			(
				await call(t, t.editor, "POST", "/api/wiki/pages", {
					title: "X",
					body: "",
				})
			).status,
		).toBe(503);
	});

	test("a request without attributes is the whole list", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const res = await call(t, null, "POST", "/api/wiki/directive", {
			name: "pages",
		});
		expect(res.status).toBe(200);
		expect(res.body.pages.map((p: { title: string }) => p.title)).toEqual([
			"Iron farm",
		]);
	});
});

describe("the features directive", () => {
	test("lists the matching features with their layer, dimension, coordinates, page and summary", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const farm = await addFeature(t, t.editor, layer, { name: "Farm" });
		await call(t, t.editor, "PATCH", `/api/features/${farm.id}`, {
			page: { slug: "Iron farm", section: "layout" },
		});
		await addFeature(t, t.editor, layer, {
			name: "Plain",
			geometry: [100, 200],
			popup: "**Bold** text.\n\nMore",
		});

		const res = await features(t, null, {
			columns: "name,layer,coordinates,page,summary",
		});
		expect(res.status).toBe(200);
		expect(res.body.columns).toEqual([
			"name",
			"layer",
			"coordinates",
			"page",
			"summary",
		]);
		expect(res.body.sort).toBe("name");
		expect(res.body.total).toBe(2);
		expect(res.body.truncated).toBe(false);
		expect(res.body.rows).toEqual([
			{
				id: farm.id,
				name: "Farm",
				type: "pin",
				dimension: "overworld",
				layer: { id: layer, name: "Bases", color: "red" },
				owner: null,
				builders: [],
				coordinates: [10, 20],
				page: {
					id: page.id,
					slug: "Iron_farm",
					title: "Iron farm",
					section: "layout",
					summary: "It has a clock.",
					deleted: false,
				},
				summary: "It has a clock.",
			},
			expect.objectContaining({
				name: "Plain",
				coordinates: [100, 200],
				page: null,
				summary: "**Bold** text.",
			}),
		]);
	});

	test("the default columns and the filter, with the sort", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const layer = await makeLayer(t, t.editor, "Bases");
		const linkedFarm = await addFeature(t, t.editor, layer, { name: "Linked" });
		await call(t, t.editor, "PATCH", `/api/features/${linkedFarm.id}`, {
			page: { slug: "Iron farm" },
		});
		await addFeature(t, t.editor, layer, { name: "Zed", geometry: [-5, 9] });
		await addFeature(t, t.editor, layer, { name: "Mid", geometry: [30, 0] });

		const byName = await features(t, null, {});
		expect(byName.body.columns).toEqual(["name", "layer", "coordinates"]);
		expect(names(byName.body.rows)).toEqual(["Linked", "Mid", "Zed"]);

		const byX = await features(t, null, { sort: "coordinates" });
		expect(names(byX.body.rows)).toEqual(["Zed", "Linked", "Mid"]);
		expect(byX.body.sort).toBe("coordinates");

		const linkedOnly = await features(t, null, { filter: "has:page" });
		expect(names(linkedOnly.body.rows)).toEqual(["Linked"]);
		const notLinked = await features(t, null, { filter: "-has:page" });
		expect(names(notLinked.body.rows)).toEqual(["Mid", "Zed"]);
		const pageFilter = await features(t, null, { filter: 'page:"Iron farm"' });
		expect(names(pageFilter.body.rows)).toEqual(["Linked"]);

		const byPage = await features(t, null, { sort: "page" });
		expect(names(byPage.body.rows)).toEqual(["Zed", "Mid", "Linked"]);
	});

	test("a feature's centre is its point, or the middle of a line's or an area's box", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Shapes");
		await addFeature(t, t.editor, layer, {
			type: "line",
			name: "Road",
			geometry: [
				[0, 0],
				[50, 80],
			],
		});
		await addFeature(t, t.editor, layer, {
			type: "polygon",
			name: "Box",
			geometry: [
				[0, 0],
				[30, 0],
				[30, 30],
				[0, 30],
			],
		});
		const res = await features(t, null, { columns: "name,coordinates" });
		expect(res.body.rows).toEqual([
			expect.objectContaining({ name: "Box", coordinates: [15, 15] }),
			expect.objectContaining({ name: "Road", coordinates: [25, 40] }),
		]);
	});

	test("the dimension limits the rows, and an unknown one is 400", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		await addFeature(t, t.editor, layer, { name: "Farm" });
		const netherLayer = await makeLayer(t, t.editor, "Hells", {
			dimension: "nether",
		});
		await addFeature(t, t.editor, netherLayer, { name: "Fort" });

		expect(names((await features(t, null, {})).body.rows).sort()).toEqual([
			"Farm",
			"Fort",
		]);
		const only = await features(t, null, { dimension: "nether" });
		expect(names(only.body.rows)).toEqual(["Fort"]);
		expect(only.body.rows[0].dimension).toBe("nether");

		expect(await features(t, null, { dimension: "nowhere" })).toMatchObject({
			status: 400,
			body: {
				error: "invalid request",
				issues: [
					{
						path: ["attributes", "dimension"],
						message: "There is no dimension “nowhere”.",
					},
				],
			},
		});
	});

	test("a bad filter answers 400 with the position, a bad column or sort answers 400", async () => {
		const t = await boot();
		const bad = await features(t, null, { filter: "a (b" });
		expect(bad.status).toBe(400);
		expect(bad.body.error).toBe("invalid filter");
		expect(bad.body.issues).toEqual([
			{
				path: ["attributes", "filter"],
				message: expect.any(String),
				at: 2,
			},
		]);

		const column = await features(t, null, { columns: "name,colour" });
		expect(column).toMatchObject({
			status: 400,
			body: {
				error: "invalid request",
				issues: [{ path: ["attributes", "columns"] }],
			},
		});
		expect(
			(await features(t, null, { sort: "popularity" })).body.issues,
		).toEqual([
			{
				path: ["attributes", "sort"],
				message:
					"Unknown sort “popularity”. Use name, owner, builders, coordinates, layer, page, summary.",
			},
		]);
	});

	test("the rows are the first sorted ones, capped; the total and truncated say so", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Many");
		const items = Array.from({ length: 520 }, (_, i) =>
			pin({ name: `F${i}`, geometry: [i, 0] }),
		);
		const imported = await call(
			t,
			t.editor,
			"POST",
			`/api/layers/${layer}/import`,
			items,
		);
		expect(imported.status).toBe(201);

		const res = await features(t, null, { sort: "coordinates" });
		expect(res.body.total).toBe(520);
		expect(res.body.truncated).toBe(true);
		expect(res.body.rows).toHaveLength(500);
		expect(res.body.rows[0].coordinates).toEqual([0, 0]);
		expect(res.body.rows[499].coordinates).toEqual([499, 0]);
	});

	test("private layers and their features are left out, not masked, and their names never show", async () => {
		const t = await boot();
		const open = await makeLayer(t, t.editor, "Open");
		await addFeature(t, t.editor, open, { name: "Visible" });
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await addFeature(t, t.editor, secret, {
			name: "Hidden",
			popup: "Secret popup",
			geometry: [5, 5],
		});

		const anon = await features(t, null, {});
		expect(names(anon.body.rows)).toEqual(["Visible"]);
		expect(anon.body.total).toBe(1);
		const everything = JSON.stringify(anon.body);
		expect(everything).not.toContain("Secret");
		expect(everything).not.toContain("Hidden");

		expect(
			(await features(t, null, { filter: "layer:Secret" })).body.total,
		).toBe(0);
		expect(
			(await features(t, null, { filter: "-layer:Secret" })).body.total,
		).toBe(1);
		expect((await features(t, null, { filter: "Hidden" })).body.total).toBe(0);

		const creator = await features(t, t.editor, { filter: "Hidden" });
		expect(names(creator.body.rows)).toEqual(["Hidden"]);
		expect(creator.body.rows[0].layer.name).toBe("Secret");
	});

	test("a feature shown in a public layer is listed under the public one", async () => {
		const t = await boot();
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		const open = await makeLayer(t, t.editor, "Open");
		await addFeature(t, t.editor, secret, { name: "Shared", alsoIn: [open] });
		const anon = await features(t, null, {});
		expect(anon.body.rows).toHaveLength(1);
		expect(anon.body.rows[0].layer).toEqual({
			id: open,
			name: "Open",
			color: "red",
		});
	});

	test("within: uses the areas the viewer may see", async () => {
		const t = await boot();
		const area = await makeLayer(t, t.editor, "Area");
		const bases = await makeLayer(t, t.editor, "Bases");
		const box = await addFeature(t, t.editor, area, {
			type: "polygon",
			name: "Box",
			geometry: [
				[0, 0],
				[30, 0],
				[30, 30],
				[0, 30],
			],
		});
		await addFeature(t, t.editor, bases, { name: "In", geometry: [5, 5] });
		await addFeature(t, t.editor, bases, { name: "Out", geometry: [90, 5] });

		const inside = await features(t, null, { filter: `within:${box.id}` });
		expect(names(inside.body.rows)).toEqual(["In"]);

		const secretArea = await makeLayer(t, t.editor, "Secret area", {
			visibility: "private",
		});
		const secret = await addFeature(t, t.editor, secretArea, {
			type: "polygon",
			name: "Vault",
			geometry: [
				[-10, -10],
				[40, -10],
				[40, 40],
				[-10, 40],
			],
		});
		const hidden = await features(t, null, { filter: `within:${secret.id}` });
		expect(hidden.body.rows).toEqual([]);
		const mine = await features(t, t.editor, { filter: `within:${secret.id}` });
		expect(names(mine.body.rows)).toEqual(["Box", "In"]);
	});
});

describe("the pages directive", () => {
	test("lists the pages that match the page filter, by title, with the total", async () => {
		const t = await boot();
		await makePage(t, "Iron farm", "---\ntags: farm\n---\nIron.");
		await makePage(t, "Gold mine", "---\ntags: mine\n---\nGold.");
		await makePage(t, "Brick works", "---\ntags: farm, factory\n---\nBricks.");

		const res = await directive(t, null, "pages", { filter: "tag:farm" });
		expect(res.status).toBe(200);
		expect(res.body.pages.map((p: { title: string }) => p.title)).toEqual([
			"Brick works",
			"Iron farm",
		]);
		expect(res.body.pages[1]).toEqual({
			id: expect.any(Number),
			slug: "Iron_farm",
			title: "Iron farm",
			summary: "Iron.",
			properties: { tags: "farm" },
			updatedAt: expect.any(Number),
		});
		expect(res.body.total).toBe(2);
		expect(res.body.truncated).toBe(false);

		const not = await directive(t, null, "pages", { filter: "-tags:farm" });
		expect(not.body.pages.map((p: { title: string }) => p.title)).toEqual([
			"Gold mine",
		]);
	});

	test("sorts by update, limits the rows and says how many there are", async () => {
		const t = await boot();
		await makePage(t, "Alpha");
		const beta = await makePage(t, "Beta");
		await makePage(t, "Gamma");
		await call(t, t.editor, "PUT", "/api/wiki/pages/Beta", {
			baseRevisionId: beta.revisionId,
			title: "Beta",
			body: "Changed.",
		});

		const updated = await directive(t, null, "pages", { sort: "updated" });
		expect(updated.body.pages.map((p: { title: string }) => p.title)).toEqual([
			"Beta",
			"Gamma",
			"Alpha",
		]);
		const limited = await directive(t, null, "pages", {
			sort: "updated",
			limit: "2",
		});
		expect(limited.body.pages).toHaveLength(2);
		expect(limited.body.total).toBe(3);
		expect(limited.body.truncated).toBe(true);
	});

	test("deleted pages are not listed; bad input answers 400", async () => {
		const t = await boot();
		await makePage(t, "Alpha");
		await makePage(t, "Beta");
		await call(t, t.editor, "DELETE", "/api/wiki/pages/Beta", {});
		expect(
			(await directive(t, null, "pages")).body.pages.map(
				(p: { title: string }) => p.title,
			),
		).toEqual(["Alpha"]);

		expect(await directive(t, null, "pages", { filter: "a (b" })).toMatchObject(
			{
				status: 400,
				body: {
					error: "invalid filter",
					issues: [{ path: ["attributes", "filter"], at: 2 }],
				},
			},
		);
		expect(
			(await directive(t, null, "pages", { sort: "popular" })).status,
		).toBe(400);
		expect((await directive(t, null, "pages", { limit: "0" })).status).toBe(
			400,
		);
		expect((await directive(t, null, "pages", { limit: "501" })).status).toBe(
			400,
		);
		expect((await directive(t, null, "pages", { limit: "ten" })).status).toBe(
			400,
		);
	});
});

describe("the map directive", () => {
	test("frames the matching features and links to a picture and the map", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const a = await addFeature(t, t.editor, layer, {
			name: "A",
			geometry: [100, 100],
		});
		const b = await addFeature(t, t.editor, layer, {
			name: "B",
			geometry: [300, 50],
		});
		const c = await addFeature(t, t.editor, layer, {
			name: "C",
			geometry: [-200, 400],
		});

		const res = await directive(t, null, "map");
		expect(res.status).toBe(200);
		expect(res.body.dimension).toBe("overworld");
		expect(res.body.featureIds).toEqual(
			[a.id, b.id, c.id].sort((x, y) => x - y),
		);
		expect(res.body.total).toBe(3);
		expect(res.body.truncated).toBe(false);
		// The box is -200..300 by 50..400; the padding is a tenth of the larger side (50 blocks).
		expect(res.body.bounds).toEqual({
			minX: -250,
			minZ: 0,
			maxX: 350,
			maxZ: 450,
		});

		const image = new URL(res.body.imageUrl, "http://map.test");
		expect(image.pathname).toBe("/api/preview.png");
		expect(image.searchParams.get("dim")).toBe("overworld");
		expect(image.searchParams.get("x")).toBe("50");
		expect(image.searchParams.get("z")).toBe("225");
		const picture = await t.app.request(res.body.imageUrl);
		expect(picture.status).toBe(200);
		expect(picture.headers.get("Content-Type")).toBe("image/png");

		const map = new URL(res.body.mapUrl, "http://map.test");
		expect(map.pathname).toBe("/v2/");
		expect(map.searchParams.get("dim")).toBe("overworld");
		expect(map.searchParams.get("x")).toBe("50");
		expect(map.searchParams.get("z")).toBe("225");
		// The smallest zoom whose view fits the box (1200 by 630 pixels), to two decimals.
		expect(map.searchParams.get("zoom")).toBe("-0.48");
		expect(map.searchParams.has("filter")).toBe(false);
	});

	test("the filter is kept in the picture and map links; only matches are framed", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		await addFeature(t, t.editor, layer, { name: "Farm", geometry: [0, 0] });
		await addFeature(t, t.editor, layer, {
			name: "Far",
			geometry: [1000, 1000],
		});

		const res = await directive(t, null, "map", { filter: "Farm" });
		expect(res.body.featureIds).toHaveLength(1);
		expect(res.body.bounds).toEqual({
			minX: -16,
			minZ: -16,
			maxX: 16,
			maxZ: 16,
		});
		expect(
			new URL(res.body.imageUrl, "http://m").searchParams.get("filter"),
		).toBe("Farm");
		expect(
			new URL(res.body.mapUrl, "http://m").searchParams.get("filter"),
		).toBe("Farm");
	});

	test("no match gives no bounds, picture or map", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		await addFeature(t, t.editor, layer, { name: "Farm" });
		expect(
			await directive(t, null, "map", { filter: "nothing" }),
		).toMatchObject({
			status: 200,
			body: {
				dimension: "overworld",
				bounds: null,
				featureIds: [],
				total: 0,
				truncated: false,
				imageUrl: null,
				mapUrl: null,
			},
		});
	});

	test("the dimension can be named, an unknown one is 400, and private features stay out", async () => {
		const t = await boot();
		const hells = await makeLayer(t, t.editor, "Hells", {
			dimension: "nether",
		});
		await addFeature(t, t.editor, hells, { name: "Fort", geometry: [1, 1] });
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await addFeature(t, t.editor, secret, { name: "Vault", geometry: [2, 2] });

		const res = await directive(t, null, "map", { dimension: "nether" });
		expect(res.body.dimension).toBe("nether");
		expect(res.body.featureIds).toHaveLength(1);
		expect(new URL(res.body.imageUrl, "http://m").searchParams.get("dim")).toBe(
			"nether",
		);

		const none = await directive(t, null, "map", { filter: "Vault" });
		expect(none.body.featureIds).toEqual([]);
		expect(none.body.bounds).toBeNull();
		expect(JSON.stringify(none.body)).not.toContain("Vault");

		expect(
			await directive(t, null, "map", { dimension: "moon" }),
		).toMatchObject({
			status: 400,
			body: {
				error: "invalid request",
				issues: [{ path: ["attributes", "dimension"] }],
			},
		});
	});

	test("a bad filter answers 400", async () => {
		const t = await boot();
		expect(await directive(t, null, "map", { filter: "x (" })).toMatchObject({
			status: 400,
			body: {
				error: "invalid filter",
				issues: [{ path: ["attributes", "filter"], at: 2 }],
			},
		});
	});

	test("a picture of a line or an area is framed on every point", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Shapes");
		await addFeature(t, t.editor, layer, {
			type: "line",
			name: "Road",
			geometry: [
				[0, 0],
				[400, 80],
			],
		});
		const res = await directive(t, null, "map");
		expect(res.body.bounds).toEqual({
			minX: -40,
			minZ: -40,
			maxX: 440,
			maxZ: 120,
		});
	});
});

describe("maps of an area", () => {
	test("an area is shown as given, with the features in it", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		const inside = await addFeature(t, t.editor, layer, {
			name: "In",
			geometry: [10, 10],
		});
		await addFeature(t, t.editor, layer, { name: "Out", geometry: [900, 900] });

		const res = await directive(t, null, "map", { area: "100,-100,-100,100" });
		expect(res.status).toBe(200);
		expect(res.body.bounds).toEqual({
			minX: -100,
			minZ: -100,
			maxX: 100,
			maxZ: 100,
		});
		expect(res.body.featureIds).toEqual([inside.id]);
		const map = new URL(res.body.mapUrl, "http://map.test");
		expect(map.searchParams.get("x")).toBe("0");
		expect(map.searchParams.get("z")).toBe("0");
		expect(map.searchParams.has("filter")).toBe(false);
	});

	test("an empty area still has its picture; a point with a radius is a square", async () => {
		const t = await boot();
		const res = await directive(t, null, "map", {
			x: "500",
			z: "-300",
			radius: "50",
		});
		expect(res.status).toBe(200);
		expect(res.body.featureIds).toEqual([]);
		expect(res.body.bounds).toEqual({
			minX: 450,
			minZ: -350,
			maxX: 550,
			maxZ: -250,
		});
		expect(res.body.imageUrl).toStartWith("/api/preview.png?");
	});

	test("bad areas answer 400", async () => {
		const t = await boot();
		for (const attributes of [
			{ area: "1,2,3" },
			{ area: "a,b,c,d" },
			{ area: "0,0,0,0" },
			{ x: "5" },
			{ x: "5", z: "5", radius: "-1" },
		] as Record<string, string>[]) {
			const res = await directive(t, null, "map", attributes);
			expect(res.status).toBe(400);
		}
	});
});

describe("the count directive", () => {
	test("counts features, in an area, and pages", async () => {
		const t = await boot();
		const layer = await makeLayer(t, t.editor, "Bases");
		await addFeature(t, t.editor, layer, { name: "Alpha", geometry: [0, 0] });
		await addFeature(t, t.editor, layer, {
			name: "Zulu",
			geometry: [500, 500],
		});
		await makePage(t, "Iron farm");
		await makePage(t, "Notes", "Just words.");

		expect((await directive(t, null, "count")).body).toEqual({
			of: "features",
			count: 2,
		});
		expect(
			(
				await directive(t, null, "count", {
					dimension: "overworld",
					area: "-10,-10,10,10",
				})
			).body.count,
		).toBe(1);
		expect(
			(await directive(t, null, "count", { filter: "zulu" })).body.count,
		).toBe(1);
		expect((await directive(t, null, "count", { of: "pages" })).body).toEqual({
			of: "pages",
			count: 2,
		});
		expect(
			(await directive(t, null, "count", { of: "pages", filter: "tags:farm" }))
				.body.count,
		).toBe(1);
	});

	test("an area needs its dimension; bad input answers 400", async () => {
		const t = await boot();
		for (const attributes of [
			{ area: "0,0,10,10" },
			{ of: "players" },
			{ filter: "type:" },
		] as Record<string, string>[]) {
			const res = await directive(t, null, "count", attributes);
			expect(res.status).toBe(400);
		}
	});

	test("private features are not counted for those who can't see them", async () => {
		const t = await boot();
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await addFeature(t, t.editor, secret, { name: "Hidden" });
		expect((await directive(t, null, "count")).body.count).toBe(0);
		expect((await directive(t, t.editor, "count")).body.count).toBe(1);
	});
});

describe("the directive's token scope", () => {
	test("a token with no wiki scope can still ask", async () => {
		const t = await boot();
		const token = await createApiToken(t.db, "other", "reader", null, []);
		const res = await directive(
			t,
			{ auth: { Authorization: `Bearer ${token.token}` } },
			"pages",
		);
		expect(res.status).toBe(200);
	});
});

describe("limits and reuse of answers", () => {
	test("resolving and directive data are limited per client, with a 429 in the usual shape", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		t.services.wikiReadLimiter = createRateLimiter(2);
		const resolve = (ip?: string) =>
			t.app.request("/api/wiki/resolve", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(ip ? { "X-Forwarded-For": ip } : {}),
				},
				body: JSON.stringify({ slugs: ["Iron farm"] }),
			});
		expect((await directive(t, null, "pages")).status).toBe(200);
		expect((await resolve()).status).toBe(200);

		const limited = await resolve();
		expect(limited.status).toBe(429);
		expect(await limited.json()).toEqual({
			error: "too many wiki lookups, slow down",
		});
		expect((await directive(t, null, "pages")).status).toBe(429);

		// Another client has its own allowance, and a page read is not limited.
		expect((await resolve("203.0.113.9")).status).toBe(200);
		expect((await t.app.request("/wiki/Iron_farm")).status).toBe(200);
	});

	test("an answer is reused until the map changes, and a new one is made after", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const before = await directive(t, null, "pages");
		expect(before.body.total).toBe(1);
		const size = t.services.directiveCache.size;
		expect((await directive(t, null, "pages")).body).toEqual(before.body);
		expect(t.services.directiveCache.size).toBe(size);

		await makePage(t, "Iron mine");
		const after = await directive(t, null, "pages");
		expect(after.body.total).toBe(2);
	});

	test("answers are kept per viewer: what one may see is not given to another", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const secret = await makeLayer(t, t.editor, "Secret", {
			visibility: "private",
		});
		await addFeature(t, t.editor, secret, {
			name: "Hidden",
			page: { slug: "Iron farm" },
		});
		const anon = await features(t, null, { filter: "has:page" });
		expect(anon.body.rows).toEqual([]);
		const editor = await features(t, t.editor, { filter: "has:page" });
		expect(names(editor.body.rows)).toEqual(["Hidden"]);
		expect((await features(t, null, { filter: "has:page" })).body.rows).toEqual(
			[],
		);
	});

	test("the cache holds at most a fixed number of answers", async () => {
		const t = await boot();
		for (let i = 0; i < 205; i++)
			await directive(t, null, "pages", {
				sort: i % 2 ? "title" : "updated",
				limit: String(i + 1),
			});
		expect(t.services.directiveCache.size).toBeLessThanOrEqual(200);
	});
});
