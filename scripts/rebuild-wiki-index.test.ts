import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { createDb, runMigrations } from "../server/src/db/client";
import { users } from "../server/src/db/schema";
import { createPage, insertPageRevision } from "../server/src/pages";
import * as paths from "../server/src/paths";
import { cleanupTempDirs, makeTempDir } from "../server/test/helpers";
import { rebuildWikiIndex } from "./rebuild-wiki-index";

afterAll(cleanupTempDirs);

describe("wiki:reindex", () => {
	test("makes the page index again from the revisions", () => {
		const dir = makeTempDir();
		const db = createDb(paths.dbFile(dir));
		runMigrations(db);
		db.insert(users)
			.values({ id: "ann", username: "ann", lastLoginAt: Date.now() })
			.run();
		db.transaction((tx) => {
			createPage(tx, "ann", {
				title: "Iron farm",
				body: "A [[Mine]].",
				comment: "",
			});
			createPage(tx, "ann", { title: "Mine", body: "Deep.", comment: "" });
		});
		db.$client.run("DELETE FROM page_current");
		db.$client.run("DELETE FROM page_links");
		db.$client.close();

		expect(rebuildWikiIndex(dir)).toBe(paths.dbFile(dir));

		const again = createDb(paths.dbFile(dir));
		const slugs = again.$client
			.query<{ slug: string }, []>(
				"SELECT slug FROM page_current ORDER BY slug",
			)
			.all()
			.map((r) => r.slug);
		expect(slugs).toEqual(["Iron_farm", "Mine"]);
		const links = again.$client
			.query<{ n: number }, []>("SELECT count(*) AS n FROM page_links")
			.get();
		expect(links?.n).toBe(1);
		again.$client.close();
	});

	test("a revision dated before the page's latest goes into its history, and the page stays", () => {
		const dir = makeTempDir();
		const db = createDb(paths.dbFile(dir));
		runMigrations(db);
		db.insert(users)
			.values({ id: "ann", username: "ann", lastLoginAt: Date.now() })
			.run();
		const made = db.transaction((tx) =>
			createPage(tx, "ann", { title: "Farm", body: "new", comment: "" }),
		);
		if (!made.ok) throw new Error("not made");
		const old = db.transaction((tx) =>
			insertPageRevision(tx, made.pageId, "ann", {
				title: "Old farm",
				body: "old",
				comment: "",
				createdAt: 1000,
			}),
		);
		expect(old.ok && old.slug).toBe("Farm");
		const current = () =>
			db.$client
				.query<{ body: string; slug: string }, []>(
					"SELECT r.body, c.slug FROM page_current c JOIN page_revisions r ON r.id = c.revision_id",
				)
				.get();
		expect(current()).toEqual({ body: "new", slug: "Farm" });
		db.$client.close();

		rebuildWikiIndex(dir);
		const again = createDb(paths.dbFile(dir));
		expect(
			again.$client
				.query<{ body: string; slug: string }, []>(
					"SELECT r.body, c.slug FROM page_current c JOIN page_revisions r ON r.id = c.revision_id",
				)
				.get(),
		).toEqual({ body: "new", slug: "Farm" });
		// Ordered by time, the page was renamed from its old title, which leads to it.
		expect(
			again.$client
				.query<{ slug: string }, []>("SELECT slug FROM page_redirects")
				.all(),
		).toEqual([{ slug: "Old_farm" }]);
		again.$client.close();
	});

	test("refuses a folder with no database, and makes none", () => {
		const dir = makeTempDir();
		expect(() => rebuildWikiIndex(dir)).toThrow("no database at");
		expect(existsSync(paths.dbFile(dir))).toBe(false);
	});
});
