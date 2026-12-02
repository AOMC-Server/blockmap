import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createDb, runMigrations } from "../server/src/db/client";
import { insertPageRevision } from "../server/src/pages";
import * as paths from "../server/src/paths";
import { cleanupTempDirs, makeTempDir } from "../server/test/helpers";
import { parseBody } from "../shared/src/wiki";
import { parseTableBody, writeTable } from "../shared/src/wiki/table";
import { importWiki, type Source } from "./import-miraheze";
import {
	convertTitle,
	extractPieces,
	fileNamesIn,
	finishMarkdown,
	infoboxFrontMatter,
	infoboxPlayer,
	isRedirect,
	parseFileLink,
	wikitextToMarkdown,
} from "./lib/mediawiki";
import { cellText, cssColour, parseMwTable } from "./lib/wikitable";

afterAll(cleanupTempDirs);

function getPageId(db: ReturnType<typeof createDb>, title: string): number {
	return db.$client
		.query<{ page_id: number }, [string]>(
			"SELECT page_id FROM page_current WHERE title = ?",
		)
		.get(title)!.page_id;
}

const T0 = Date.parse("2020-01-01T00:00:00Z");

const source: Source = {
	listPages: async () => ["Iron farm", "Old", "Docs/Setup"],
	history: async (title, namespace) => ({
		title,
		namespace,
		revisions:
			title === "Old"
				? [{ timestamp: T0, user: "Zed", comment: "", body: "#REDIRECT [[X]]" }]
				: [
						{ timestamp: T0, user: "Zed", comment: "first", body: "one" },
						{ timestamp: T0 + 1000, user: "1.2.3.4", comment: "", body: "two" },
					],
	}),
	convert: async (s) => s,
};

function setup() {
	const dir = makeTempDir();
	const db = createDb(paths.dbFile(dir));
	runMigrations(db);
	db.$client.run(
		"INSERT INTO users (id, username, created_at, last_login_at) VALUES ('123', 'zed', 0, 0)",
	);
	db.$client.close();
	return dir;
}

const opts = (dataDir: string) => ({
	dataDir,
	site: "https://x.miraheze.org",
	namespaces: [0],
	only: [],
	userMap: { Zed: "123" },
	raw: false,
	dryRun: false,
});

describe("import-miraheze", () => {
	test("keeps revision times and authors, and a rerun adds nothing", async () => {
		const dir = setup();
		const report = await importWiki(opts(dir), source);
		expect(report.revisions).toBe(4);
		expect(report.skipped.length).toBe(1);

		const db = createDb(paths.dbFile(dir));
		const rows = db.$client
			.query<{ title: string; author_id: string; created_at: number }, []>(
				"SELECT title, author_id, created_at FROM page_revisions WHERE title = 'Iron farm' ORDER BY id",
			)
			.all();
		expect(rows.map((r) => [r.author_id, r.created_at])).toEqual([
			["123", T0],
			["miraheze:x.miraheze.org:1.2.3.4", T0 + 1000],
		]);
		const slugs = db.$client
			.query<{ slug: string }, []>(
				"SELECT slug FROM page_current ORDER BY slug",
			)
			.all();
		expect(slugs.map((s) => s.slug)).toEqual(["Docs_-_Setup", "Iron_farm"]);
		db.$client.close();

		const again = await importWiki(opts(dir), source);
		expect(again.revisions).toBe(0);
	});

	test("a dry run writes nothing", async () => {
		const dir = setup();
		const report = await importWiki({ ...opts(dir), dryRun: true }, source);
		expect(report.revisions).toBe(4);
		const db = createDb(paths.dbFile(dir));
		expect(db.$client.query("SELECT 1 FROM page_revisions").all().length).toBe(
			0,
		);
		db.$client.close();
	});
});

describe("front page", () => {
	test("the site's main page becomes the front page when none is set", async () => {
		const dir = setup();
		const pre = createDb(paths.dbFile(dir));
		pre.$client.run(
			"INSERT INTO map_info (id, name, tile_size, created_at) VALUES (1, 'm', 512, 0)",
		);
		pre.$client.close();
		await importWiki(opts(dir), {
			...source,
			mainPage: async () => "Iron farm",
		});
		const db = createDb(paths.dbFile(dir));
		const home = db.$client
			.query<{ slug: string }, []>(
				"SELECT slug FROM page_current c JOIN map_info m ON m.home_page_id = c.page_id",
			)
			.get();
		expect(home?.slug).toBe("Iron_farm");
		db.$client.close();
	});
});

describe("player pages", () => {
	test("an infobox page becomes the player's own page and is purged with the import", async () => {
		const dir = setup();
		let lookups = 0;
		const mojang = {
			idByName: async (name: string) => {
				lookups++;
				return { uuid: "8667ba71-b85a-4004-af54-457a9734eed8", name };
			},
		};
		const withInfobox: Source = {
			...source,
			listPages: async () => ["Zed page"],
			history: async (title, namespace) => ({
				title,
				namespace,
				revisions: [
					{
						timestamp: T0,
						user: "Zed",
						comment: "",
						body: "{{Infobox player\n|username = Zed_01\n}}\nHi",
					},
				],
			}),
		};
		const report = await importWiki(
			{ ...opts(dir), detectPlayers: true, mojang },
			withInfobox,
		);
		expect(report.skipped).toEqual([]);
		const db = createDb(paths.dbFile(dir));
		const row = db.$client
			.query<{ slug: string }, []>(
				"SELECT c.slug FROM players p JOIN page_current c ON c.page_id = p.page_id",
			)
			.get();
		expect(row?.slug).toBe("Player:Zed_01");
		expect(lookups).toBe(1);
		db.$client.close();

		const purged = await importWiki({ ...opts(dir), purge: true }, withInfobox);
		expect(purged.purged?.pagesDeleted).toBe(1);
		const after = createDb(paths.dbFile(dir));
		expect(
			after.$client.query("SELECT 1 FROM page_revisions").all().length,
		).toBe(0);
		after.$client.close();
	});
});

describe("pictures", () => {
	test("pages' pictures are copied once into Wiki/<host>, and purged with the import", async () => {
		const dir = setup();
		const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
		let downloads = 0;
		const withPictures: Source = {
			listPages: async () => ["Farm", "Mine"],
			history: async (title, namespace) => ({
				title,
				namespace,
				revisions: [
					{
						timestamp: T0,
						user: "Zed",
						comment: "",
						body: "[[File:Farm_pic.png|thumb|Farm]] [[File:Nope.png]]",
					},
				],
			}),
			convert: async (s, o) =>
				s.replace(/\[\[File:([^|\]]+)[^\]]*\]\]/g, (_m, n: string) => {
					const url = o?.image?.(n.replace(/_/g, " "));
					return url ? `![](${url})` : "missing";
				}),
			images: {
				imageInfo: async (names) =>
					new Map(
						names.map((n) => [
							n,
							n === "Farm pic.png"
								? {
										name: n,
										url: "https://x/farm.png",
										thumbUrl: null,
										bytes: png.byteLength,
										timestamp: T0,
										user: "Zed",
									}
								: null,
						]),
					),
				download: async () => {
					downloads++;
					return png;
				},
			},
		};
		const report = await importWiki(opts(dir), withPictures);
		expect(report.images).toBe(1);
		expect(downloads).toBe(1);
		expect(report.skipped).toEqual([
			"picture Nope.png: no such file on the source wiki",
		]);

		const db = createDb(paths.dbFile(dir));
		const body = db.$client
			.query<{ body: string }, []>(
				"SELECT body FROM page_revisions ORDER BY id LIMIT 1",
			)
			.get()?.body;
		expect(body).toBe("![](/files/Wiki/x.miraheze.org/Farm%20pic.png) missing");
		const entry = db.$client
			.query<{ hash: string; uploaded_by: string; created_at: number }, []>(
				"SELECT hash, uploaded_by, created_at FROM file_entries",
			)
			.get();
		expect(entry?.uploaded_by).toBe("123");
		expect(entry?.created_at).toBe(T0);
		const file = join(paths.filesDir(dir), entry?.hash ?? "");
		expect(existsSync(file)).toBe(true);
		db.$client.close();

		// Already there: not downloaded again.
		await importWiki(opts(dir), withPictures);
		expect(downloads).toBe(1);

		await importWiki({ ...opts(dir), purge: true }, withPictures);
		const after = createDb(paths.dbFile(dir));
		expect(after.$client.query("SELECT 1 FROM file_entries").all().length).toBe(
			0,
		);
		after.$client.close();
		expect(existsSync(file)).toBe(false);
	});
});

describe("purging an import", () => {
	test("a reimport puts the history back under edits made here; a purge keeps only those edits", async () => {
		const dir = setup();
		await importWiki(opts(dir), source);
		const db = createDb(paths.dbFile(dir));
		const native = insertPageRevision(db, getPageId(db, "Iron farm"), "123", {
			title: "Iron farm",
			body: "mine",
			comment: "",
		});
		expect(native.ok).toBe(true);
		db.$client.close();

		const again = await importWiki({ ...opts(dir), reimport: true }, source);
		// "Iron farm" was edited here: its history comes back under that edit, which stays current.
		expect(again.revisions).toBe(4);
		expect(again.skipped).toEqual(["Old: redirect or no readable text"]);
		const db2 = createDb(paths.dbFile(dir));
		const pageId = getPageId(db2, "Iron farm");
		expect(pageId).toBe(native.ok ? native.pageId : -1);
		const history = db2.$client
			.query<{ body: string; import_source: string | null }, [number]>(
				"SELECT body, import_source FROM page_revisions WHERE page_id = ? ORDER BY created_at, id",
			)
			.all(pageId);
		expect(history.map((r) => [r.body, r.import_source !== null])).toEqual([
			["one", true],
			["two", true],
			["mine", false],
		]);
		const current = db2.$client
			.query<{ body: string; created_by: string }, [number]>(
				"SELECT r.body, c.created_by FROM page_current c JOIN page_revisions r ON r.id = c.revision_id WHERE c.page_id = ?",
			)
			.get(pageId);
		expect(current).toEqual({ body: "mine", created_by: "123" });
		db2.$client.close();

		// And again: nothing is doubled.
		const third = await importWiki({ ...opts(dir), reimport: true }, source);
		expect(third.revisions).toBe(4);
		const db3 = createDb(paths.dbFile(dir));
		expect(
			db3.$client
				.query("SELECT 1 FROM page_revisions WHERE page_id = ?")
				.all(pageId).length,
		).toBe(3);
		db3.$client.close();

		// A purge on its own keeps the edit made here, and only that.
		const purged = await importWiki({ ...opts(dir), purge: true }, source);
		expect(purged.purged).toMatchObject({
			revisions: 4,
			pagesDeleted: 1,
			pagesKept: 1,
			users: 1,
		});
		const after = createDb(paths.dbFile(dir));
		const rows = after.$client
			.query<{ body: string }, []>(
				"SELECT body FROM page_current c JOIN page_revisions r ON r.id = c.revision_id",
			)
			.all();
		expect(rows.map((r) => r.body)).toEqual(["mine"]);
		after.$client.close();
	});
});

describe("mediawiki conversion helpers", () => {
	test("titles", () => {
		expect(convertTitle("Docs/Setup_guide")).toBe("Docs - Setup guide");
		expect(convertTitle("A [b]")).toBe("A b");
	});
	test("infobox players", () => {
		expect(
			infoboxPlayer("{{Infobox player\n|username = Bob\n}}", "Bobby"),
		).toBe("Bob");
		expect(infoboxPlayer("{{infobox_player}}", "Bobby")).toBe("Bobby");
		expect(infoboxPlayer("{{Infobox farm}}", "X")).toBeNull();
	});
	test("redirects", () => {
		expect(isRedirect("#redirect [[A]]")).toBe(true);
		expect(isRedirect("text")).toBe(false);
	});
	test("wiki links and images", () => {
		expect(
			finishMarkdown(
				'See [the mine](Deep_mine "x"), [Spawn](Spawn "x"), [sec](Spawn#Big_one "x") ![pic](File:A_b.png "x")',
			),
		).toBe(
			"See [[Deep mine|the mine]], [[Spawn]], [[Spawn#Big one|sec]] *[image: pic]*",
		);
	});

	test("tables, templates, pictures and galleries are held back from pandoc", () => {
		const { text, pieces } = extractPieces(
			"{{Infobox x|a={{y}}}}\nHi {{Coord|1}} there{{clear}} [[File:A b.png|thumb|The [[x|y]]]] more\n{|\n| a\n|}\n<gallery>\nC.png|c\n</gallery>\n<noinclude>keep</noinclude>__NOTOC__",
		);
		expect(pieces.map((p) => [p.kind, p.source, p.block])).toEqual([
			["template", "{{Infobox x|a={{y}}}}", true],
			["template", "{{Coord|1}}", false],
			["image", "[[File:A b.png|thumb|The [[x|y]]]]", true],
			["table", "{|\n| a\n|}", true],
			["gallery", "<gallery>\nC.png|c\n</gallery>", true],
		]);
		expect(text).not.toMatch(/\{\{|\[\[|NOTOC/);
		expect(text).toContain("keep");
		expect(text).toContain("\n\nmore");
	});

	test("picture links", () => {
		expect(
			parseFileLink("[[File:big_farm.png|thumb|left|alt=A farm|The [[Farm]]]]"),
		).toEqual({
			name: "Big farm.png",
			frame: true,
			width: "220px",
			align: "left",
			alt: "A farm",
			caption: "The [[Farm]]",
		});
		expect(parseFileLink("[[Image:A.png|50x40px|link=X]]")).toMatchObject({
			name: "A.png",
			frame: false,
			width: "50px",
			align: null,
			caption: "",
		});
		expect(
			fileNamesIn(
				"[[File:a_b.png]] {{Infobox|image = c.png}} <gallery>\nFile:d.png|x\n</gallery>",
			).sort(),
		).toEqual(["A b.png", "C.png", "D.png"]);
	});

	test("MediaWiki tables are read with spans, colours and multi-line cells", () => {
		const t = parseMwTable(
			'{| class="wikitable"\n|+ Farms\n! style="background:#fc0; width:30%" | Farm !! colspan="2" | Output\n|- style="background:lightgreen"\n| rowspan=2 | [[Iron|iron farm]] || a || b\n|\n* x\n* y\n{|\n| inner\n|}\n|}',
		);
		expect(t?.caption).toBe("Farms");
		expect(
			t?.rows[0]?.map((c) => [c.header, c.colspan, c.bg, c.width, c.body]),
		).toEqual([
			[true, 1, "#ffcc00", "30%", "Farm"],
			[true, 2, null, null, "Output"],
		]);
		expect(t?.rows[1]?.map((c) => [c.rowspan, c.bg, c.body])).toEqual([
			[2, "#90ee90", "[[Iron|iron farm]]"],
			[1, "#90ee90", "a"],
			[1, "#90ee90", "b"],
			[1, "#90ee90", "* x\n* y\n{|\n| inner\n|}"],
		]);
		expect(
			[
				"#0f04",
				"00800080",
				"#ABC",
				"rgb(255, 0, 10)",
				"LightGreen",
				"nope",
			].map(cssColour),
		).toEqual(["#bbffbb", "#7fbf7f", "#aabbcc", "#ff000a", "#90ee90", null]);
		expect(cellText("a\n![p](/x)\n|b")).toBe("a\n\u200b![p](/x)\n\u200b|b");
		const odd = writeTable({
			caption: "",
			widths: "",
			model: {
				rows: [
					[
						{
							header: false,
							colspan: 1,
							rowspan: 2,
							bg: null,
							align: null,
							valign: null,
							body: cellText("`{{a|1||2}}` and x=1 | y"),
						},
						{
							header: false,
							colspan: 1,
							rowspan: 1,
							bg: null,
							align: null,
							valign: null,
							body: cellText("b"),
						},
					],
				],
			},
		});
		expect(
			parseTableBody(odd.split("\n").slice(1, -1).join("\n")).rows[0]?.map(
				(c) => [c.rowspan, c.body],
			),
		).toEqual([
			[2, "`{{a|1||2}}` and x=1 | y"],
			[1, "b"],
		]);
	});

	test("converts a page with pandoc, keeping what it cannot convert", async () => {
		if (!Bun.which("pandoc")) return;
		const md = await wikitextToMarkdown(
			"{{Infobox x|a=1|image=Pic.png}}\n{{Other|b=2}}\n== H ==\n{|\n! A !! B\n|-\n| 1 || 2\n|}\n{|\n|-\n| rowspan=2 bgcolor=red | '''1'''\n| [[File:Pic.png|20px]]\n|-\n| 2\n|}\n[[File:Pic.png|thumb|A pic]] [[File:Gone.png]]",
			{ image: (n) => (n === "Pic.png" ? "/files/Wiki/w/Pic.png" : null) },
		);
		expect(
			md.startsWith("---\ninfobox: x\na: 1\nimage: /files/Wiki/w/Pic.png\n---"),
		).toBe(true);
		expect(md).toContain("## H");
		expect(md).toContain("| A   | B   |");
		expect(md).toContain(
			":::table\n| rowspan=2 bg=#ff0000 | **1**\n| ![Pic](</files/Wiki/w/Pic.png>){width=20px}\n|-\n| 2\n:::",
		);
		expect(md).toContain(
			'![A pic](</files/Wiki/w/Pic.png> "A pic"){width=220px align=right}',
		);
		expect(md).toContain("*[image: Gone.png]*");
		expect(md).toContain("{{Other|b=2}}");
		const parsed = parseBody(md);
		expect(parsed.directiveCount).toBe(2);
		expect(parsed.properties.image).toBe("/files/Wiki/w/Pic.png");
	});

	test("an infobox becomes front matter the wiki reads as properties", () => {
		const fm = infoboxFrontMatter(
			"{{Infobox location|name=High Farm|creators=[[Mozeytown]], '''Bob'''|x=1606|image=File:A.png|empty=|notes=a<br>b}}",
		);
		expect(fm).toBe(
			"---\ninfobox: location\nname: High Farm\ncreators: [[Mozeytown]], **Bob**\nx: 1606\nnotes: a, b\n---\n\n",
		);
		expect(parseBody(`${fm}Text`).properties).toMatchObject({
			infobox: "location",
			x: "1606",
		});
		expect(infoboxFrontMatter("{{Coord|1|2}}")).toBeNull();
	});
});
