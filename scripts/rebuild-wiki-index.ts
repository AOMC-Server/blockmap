import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { createDb, runMigrations } from "../server/src/db/client";
import { rebuildPageIndex } from "../server/src/pages";
import * as paths from "../server/src/paths";

/**
 * Makes the wiki's derived tables (current pages, links, properties, redirects and the search index)
 * again from the page revisions, which hold everything they are made of. Runs the migrations first,
 * as the server does on start. It is one transaction, so it is safe while the server runs.
 */
export function rebuildWikiIndex(dataDir: string): string {
	const dbFile = paths.dbFile(dataDir);
	if (!existsSync(dbFile)) throw new Error(`no database at ${dbFile}`);
	const db = createDb(dbFile);
	try {
		runMigrations(db);
		rebuildPageIndex(db);
	} finally {
		db.$client.close();
	}
	return dbFile;
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			data: { type: "string", default: process.env.DATA_DIR ?? "./data" },
		},
	});
	try {
		console.log(
			`rebuilt the wiki index of ${rebuildWikiIndex(values.data as string)}`,
		);
	} catch (err) {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	}
}
