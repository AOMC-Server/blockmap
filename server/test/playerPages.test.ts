import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { players } from "../src/db/schema";
import { bootTiles, call, cleanupTempDirs } from "./helpers";

afterAll(cleanupTempDirs);

type App = Awaited<ReturnType<typeof bootTiles>>;

const addPlayer = (t: App, name: string, uuid: string) =>
	t.db
		.insert(players)
		.values({ uuid, name })
		.returning({ id: players.id })
		.get().id;

const UUID_A = "8667ba71-b85a-4004-af54-457a9734eed8";
const UUID_B = "069a79f4-44e9-4726-a5be-fca90e38aaf5";

describe("players' pages", () => {
	test("Player: titles are reserved for players' own pages", async () => {
		const t = await bootTiles();
		const res = await call(t, t.editor, "POST", "/api/wiki/pages", {
			title: "Player:Steve",
			body: "hi",
		});
		expect(res.status).toBe(400);
		expect(res.body.issues[0].message).toContain("Player:");
	});

	test("starting a player's page makes Player:<name> and links it; again answers the same", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve_01", UUID_A);
		const made = await call(t, t.editor, "POST", `/api/players/${id}/page`);
		expect(made.status).toBe(201);
		expect(made.body.slug).toBe("Player:Steve_01");

		const player = await call(t, null, "GET", `/api/players/name:steve_01`);
		expect(player.status).toBe(200);
		expect(player.body.player.page.slug).toBe("Player:Steve_01");

		const again = await call(
			t,
			t.editor,
			"POST",
			`/api/players/${UUID_A}/page`,
		);
		expect(again.status).toBe(200);
		expect(again.body.slug).toBe("Player:Steve_01");
	});

	test("the page can be saved under its title but not renamed out of the namespace", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve", UUID_A);
		await call(t, t.editor, "POST", `/api/players/${id}/page`);
		const page = await call(t, null, "GET", "/api/wiki/pages/Player:Steve");
		const saved = await call(
			t,
			t.editor,
			"PUT",
			"/api/wiki/pages/Player:Steve",
			{
				baseRevisionId: page.body.revisionId,
				title: "Player:Steve",
				body: "Steve builds bridges.",
			},
		);
		expect(saved.status).toBe(200);
		const renamed = await call(
			t,
			t.editor,
			"PUT",
			"/api/wiki/pages/Player:Steve",
			{
				baseRevisionId: saved.body.revisionId,
				title: "Player:Alex",
				body: "Steve builds bridges.",
			},
		);
		expect(renamed.status).toBe(400);
	});

	test("a page left under an old name moves with its player when the name is taken", async () => {
		const t = await bootTiles();
		const steve = addPlayer(t, "Steve", UUID_A);
		await call(t, t.editor, "POST", `/api/players/${steve}/page`);
		// Steve renames himself; someone new takes the name.
		t.db
			.update(players)
			.set({ name: "Stevie" })
			.where(eq(players.id, steve))
			.run();
		const other = addPlayer(t, "Steve", UUID_B);

		const made = await call(t, t.editor, "POST", `/api/players/${other}/page`);
		expect(made.status).toBe(201);
		expect(made.body.slug).toBe("Player:Steve");
		const old = await call(t, null, "GET", `/api/players/${steve}`);
		expect(old.body.player.page.slug).toBe("Player:Stevie");
		const fresh = await call(t, null, "GET", `/api/players/${other}`);
		expect(fresh.body.player.page.slug).toBe("Player:Steve");
		expect(fresh.body.player.page.id).not.toBe(old.body.player.page.id);
	});

	test("starting a page needs an editor; viewers are refused", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve", UUID_A);
		const res = await call(t, null, "POST", `/api/players/${id}/page`);
		expect(res.status).toBe(401);
	});
});

describe("nicknames", () => {
	test("editors set and clear a coloured nickname; it shows wherever the player does", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve", UUID_A);
		const set = await call(t, t.editor, "PATCH", `/api/players/${id}`, {
			nickname: "<gradient red gold>Stevie</gradient> ⛏️",
		});
		expect(set.status).toBe(200);
		expect(set.body.player.nickname).toBe(
			"<gradient red gold>Stevie</gradient> ⛏️",
		);
		const list = await call(t, null, "GET", "/api/players?q=stevie");
		expect(list.body.players[0].nickname).toContain("Stevie");

		const cleared = await call(t, t.editor, "PATCH", `/api/players/${id}`, {
			nickname: "",
		});
		expect(cleared.body.player.nickname).toBeNull();
	});

	test("a nickname must show text, and leaving it out keeps it", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve", UUID_A);
		const bad = await call(t, t.editor, "PATCH", `/api/players/${id}`, {
			nickname: "<red></red>",
		});
		expect(bad.status).toBe(400);
		await call(t, t.editor, "PATCH", `/api/players/${id}`, { nickname: "S" });
		const kept = await call(t, t.editor, "PATCH", `/api/players/${id}`, {
			page: null,
		});
		expect(kept.body.player.nickname).toBe("S");
		const anon = await call(t, null, "PATCH", `/api/players/${id}`, {
			nickname: "x",
		});
		expect(anon.status).toBe(401);
	});
});

describe("moving a page to a player", () => {
	test("renames an ordinary page to Player:<name>, keeping history, and links it", async () => {
		const t = await bootTiles();
		const id = addPlayer(t, "Steve", UUID_A);
		await call(t, t.mod, "POST", "/api/wiki/pages", {
			title: "Steve the builder",
			body: "Builds bridges.",
		});
		const moved = await call(t, t.mod, "POST", `/api/players/${id}/page/move`, {
			slug: "Steve the builder",
		});
		expect(moved.status).toBe(200);
		expect(moved.body.slug).toBe("Player:Steve");

		const page = await call(t, null, "GET", "/api/wiki/pages/Player:Steve");
		expect(page.status).toBe(200);
		const history = await call(
			t,
			null,
			"GET",
			"/api/wiki/pages/Player:Steve/history",
		);
		expect(history.body.revisions.length).toBe(2);
		const old = await call(t, null, "GET", "/api/wiki/pages/Steve_the_builder");
		expect(old.body.slug ?? old.body.currentSlug).toBe("Player:Steve");
		const player = await call(t, null, "GET", `/api/players/${id}`);
		expect(player.body.player.page.slug).toBe("Player:Steve");

		const again = await call(t, t.mod, "POST", `/api/players/${id}/page/move`, {
			slug: "Steve the builder",
		});
		expect(again.status).toBe(200);
	});

	test("refused when the player already has a page, or it is another player's", async () => {
		const t = await bootTiles();
		const steve = addPlayer(t, "Steve", UUID_A);
		const alex = addPlayer(t, "Alex", UUID_B);
		await call(t, t.mod, "POST", `/api/players/${steve}/page`);
		await call(t, t.mod, "POST", "/api/wiki/pages", {
			title: "Alex notes",
			body: "x",
		});
		const taken = await call(
			t,
			t.mod,
			"POST",
			`/api/players/${steve}/page/move`,
			{ slug: "Alex notes" },
		);
		expect(taken.status).toBe(409);
		const other = await call(
			t,
			t.mod,
			"POST",
			`/api/players/${alex}/page/move`,
			{ slug: "Player:Steve" },
		);
		expect(other.status).toBe(409);
		const missing = await call(
			t,
			t.mod,
			"POST",
			`/api/players/${alex}/page/move`,
			{ slug: "Nope" },
		);
		expect(missing.status).toBe(404);
		const editor = await call(
			t,
			t.editor,
			"POST",
			`/api/players/${alex}/page/move`,
			{ slug: "Alex notes" },
		);
		expect(editor.status).toBe(403);
		const anon = await call(t, null, "POST", `/api/players/${alex}/page/move`, {
			slug: "Alex notes",
		});
		expect(anon.status).toBe(401);
	});
});

describe("links to players", () => {
	test("Player:<name> of a known player exists even with no text, and is not wanted", async () => {
		const t = await bootTiles();
		addPlayer(t, "Steve_01", UUID_A);
		await call(t, t.editor, "POST", "/api/wiki/pages", {
			title: "Notes",
			body: "Ask [[Player:Steve_01]] or [[Player:Nobody]].",
		});
		const res = await call(t, null, "POST", "/api/wiki/resolve", {
			slugs: ["Player:Steve_01", "Player:steve_01", "Player:Nobody"],
		});
		expect(res.body.pages.map((p: { exists: boolean }) => p.exists)).toEqual([
			true,
			true,
			false,
		]);
		const missing = await call(t, null, "GET", "/api/wiki/missing");
		expect(missing.body.missing.map((m: { slug: string }) => m.slug)).toEqual([
			"Player:Nobody",
		]);
	});
});
