import { afterAll, describe, expect, test } from "bun:test";
import {
	cpSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createDb, runMigrations } from "../src/db/client";
import { users } from "../src/db/schema";
import { createPage } from "../src/pages";
import { cleanupTempDirs, makeTempDir } from "./helpers";

afterAll(cleanupTempDirs);

const WIKI_MIGRATIONS = /^002[45]_/;

describe("wiki migrations", () => {
	test("upgrade a database from before the wiki, keeping its tokens", () => {
		const dir = makeTempDir();
		const db = createDb(join(dir, "db.sqlite"));

		const old = join(dir, "migrations");
		cpSync(join(import.meta.dir, "../src/db/migrations"), old, {
			recursive: true,
		});
		const journalPath = join(old, "meta/_journal.json");
		const journal = JSON.parse(readFileSync(journalPath, "utf8"));
		journal.entries = journal.entries.filter(
			(e: { idx: number }) => e.idx < 24,
		);
		writeFileSync(journalPath, JSON.stringify(journal));
		for (const file of readdirSync(old))
			if (WIKI_MIGRATIONS.test(file)) rmSync(join(old, file));
		migrate(db, { migrationsFolder: old });

		db.insert(users).values({ id: "u1", username: "u1", lastLoginAt: 0 }).run();
		db.run(
			`INSERT INTO api_tokens (user_id, name, token_hash, created_at, scopes)
			 VALUES ('u1', 'old', 'hash-old', 0, '["read","features"]')`,
		);

		runMigrations(db);

		const tokens = db.all<{ scopes: string }>(
			"SELECT scopes FROM api_tokens WHERE token_hash = 'hash-old'",
		);
		expect(tokens).toEqual([{ scopes: '["read","features"]' }]);
		db.run(
			`INSERT INTO api_tokens (user_id, name, token_hash, created_at)
			 VALUES ('u1', 'new', 'hash-new', 0)`,
		);
		const fresh = db.all<{ scopes: string }>(
			"SELECT scopes FROM api_tokens WHERE token_hash = 'hash-new'",
		);
		expect(JSON.parse(fresh[0]?.scopes ?? "[]")).toContain("wiki");

		const tables = db
			.all<{ name: string }>(
				"SELECT name FROM sqlite_master WHERE type IN ('table', 'view')",
			)
			.map((r) => r.name);
		for (const name of [
			"pages",
			"page_revisions",
			"page_current",
			"page_links",
			"page_properties",
			"page_redirects",
			"page_search",
		])
			expect(tables).toContain(name);

		const created = createPage(db, "u1", {
			title: "Iron farm",
			body: "Hi.",
			comment: "",
		});
		expect(created.ok).toBe(true);
		const found = db.all<{ rowid: number }>(
			"SELECT rowid FROM page_search WHERE page_search MATCH 'farm'",
		);
		expect(found).toHaveLength(1);
	});

	test("the live slug index only covers live pages", () => {
		const dir = makeTempDir();
		const db = createDb(join(dir, "db.sqlite"));
		runMigrations(db);
		db.insert(users).values({ id: "u1", username: "u1", lastLoginAt: 0 }).run();
		const indexes = db.all<{ name: string; sql: string }>(
			"SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'page_current'",
		);
		const live = indexes.find((i) => i.name === "page_current_live_slug");
		expect(live?.sql).toContain("WHERE");
		expect(live?.sql).toContain("deleted");
	});
});
