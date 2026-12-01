import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { createDb, runMigrations } from "../server/src/db/client";
import { users } from "../server/src/db/schema";
import { createPage } from "../server/src/pages";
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

	test("refuses a folder with no database, and makes none", () => {
		const dir = makeTempDir();
		expect(() => rebuildWikiIndex(dir)).toThrow("no database at");
		expect(existsSync(paths.dbFile(dir))).toBe(false);
	});
});
