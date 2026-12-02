import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createDb, runMigrations } from "../server/src/db/client";
import { createMojang, type Mojang } from "../server/src/mojang";
import {
	createPage,
	insertPageRevision,
	purgeImport,
	rebuildPageIndex,
} from "../server/src/pages";
import * as paths from "../server/src/paths";
import { movePageToPlayer } from "../server/src/players";
import {
	MAX_COMMENT,
	MAX_PAGE_BODY,
	normalizeTitle,
	slugKey,
	slugOf,
} from "../shared/src/wiki";
import {
	createImageStore,
	type ImageSource,
	purgeImages,
} from "./lib/importImages";
import {
	apiUrl,
	type ConvertOptions,
	convertTitle,
	download,
	fetchHistory,
	fetchImageInfo,
	fetchMainPage,
	fileNamesIn,
	infoboxPlayer,
	isRedirect,
	listPages,
	PandocMissing,
	type SourcePage,
	wikitextToMarkdown,
} from "./lib/mediawiki";

const HELP = `Imports the pages of a MediaWiki site (such as a Miraheze wiki) with every revision.

  bun run import-miraheze <site url> [options]

  --data <dir>        data directory of this server (default: $DATA_DIR or ./data)
  --namespaces 0,2    namespaces to import (default: 0, the main pages)
  --users <file>      JSON {"SourceName": "<discord id>"} to attribute a source editor's
                      revisions to an existing user of this map
  --only <title>      import just this page (repeatable)
  --raw               keep the wikitext instead of converting it to Markdown (no pandoc needed)
  --no-images         don't copy the pictures pages show (they become their caption)
  --detect-players    pages with an {{Infobox player}} become the player's own page (Player:<name>);
                      the name is looked up with Mojang, so this needs the network
  --player-pages <f>  JSON {"Source page": "MinecraftName"} of pages to make player pages
                      (also fixes pages --detect-players got wrong)
  --home              make the site's main page the front page (default: only when none is set)
  --purge             delete everything earlier imports of this site added, then stop
  --reimport          purge, then import again
  --dry-run           fetch and check everything, write nothing

Every imported revision is marked with its source ("miraheze:<host>"), so --purge removes
exactly those (and the pictures, kept in the file library's Wiki/<host> folder): pages left empty are deleted, pages that were edited here keep their own
revisions, and the placeholder users go too. Revisions keep their time, comment and author. Editors that are not in --users become
placeholder users named after them ("miraheze:<host>:<name>" is their id, so a second run
finds them again). A rerun skips revisions that are already there and adds newer ones.
Pages edited here keep those edits through --purge and --reimport: the reimport puts the
page's history back underneath them, and the edits stay the latest version.
Pages whose latest revision is a redirect, and titles already taken by another page, are skipped.
Stop the server or let it be: the import is one transaction per page, but running servers
will not announce the new pages live until they are reloaded.`;

/** Mojang lookups in flight at once. */
const LOOKUPS = 8;

export type ImportReport = {
	purged?: ReturnType<typeof purgeImport>;
	pages: number;
	revisions: number;
	images: number;
	skipped: string[];
};

type Options = {
	dataDir: string;
	site: string;
	namespaces: number[];
	only: string[];
	userMap: Record<string, string>;
	raw: boolean;
	/** Copy the pictures pages show (default true). */
	images?: boolean;
	dryRun: boolean;
	/** Make the site's main page the front page even when one is set. */
	home?: boolean;
	detectPlayers?: boolean;
	/** Source page title → Minecraft name. */
	playerPages?: Record<string, string>;
	mojang?: Pick<Mojang, "idByName">;
	purge?: boolean;
	reimport?: boolean;
	log?: (line: string) => void;
};

export type Source = {
	listPages(namespace: number): Promise<string[]>;
	history(title: string, namespace: number): Promise<SourcePage>;
	mainPage?(): Promise<string | null>;
	convert(wikitext: string, opts?: ConvertOptions): Promise<string>;
	images?: ImageSource;
};

export function liveSource(site: string): Source {
	const api = apiUrl(site);
	return {
		listPages: (ns) => listPages(api, ns),
		history: (title, ns) => fetchHistory(api, title, ns),
		mainPage: () => fetchMainPage(api),
		convert: wikitextToMarkdown,
		images: {
			imageInfo: (names) => fetchImageInfo(api, names),
			download,
		},
	};
}

export async function importWiki(
	opts: Options,
	source: Source,
): Promise<ImportReport> {
	const log = opts.log ?? (() => {});
	let dbFile = paths.dbFile(opts.dataDir);
	if (!existsSync(dbFile)) throw new Error(`no database at ${dbFile}`);
	if (opts.dryRun) {
		// Try it on a copy, so nothing real is written.
		const copy = join(mkdtempSync(join(tmpdir(), "import-dry-")), "db.sqlite");
		const src = new Database(dbFile, { readonly: true });
		src.run(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
		src.close();
		dbFile = copy;
	}
	const filesDir = opts.dryRun
		? mkdtempSync(join(tmpdir(), "import-dry-files-"))
		: paths.filesDir(opts.dataDir);
	const db = createDb(dbFile);
	const host = new URL(opts.site).hostname;
	const importSource = `miraheze:${host}`;
	const prefix = `${importSource}:`;
	const report: ImportReport = {
		pages: 0,
		revisions: 0,
		images: 0,
		skipped: [],
	};
	const convert = opts.raw
		? async (s: string, _o?: ConvertOptions) => s
		: source.convert;

	// Pages a purge kept because they were edited here, by the title they were imported under:
	// the import puts their history back under those edits.
	const keptPages = new Map<string, number>();

	try {
		runMigrations(db);
		if (opts.purge || opts.reimport) {
			// Pictures first: their uploaders are among the placeholder users the purge removes.
			const files = purgeImages(db, filesDir, host);
			report.purged = purgeImport(db, importSource);
			log(
				`purged ${report.purged.revisions} revisions, ${report.purged.pagesDeleted} pages, ${files} pictures, ${report.purged.users} users`,
			);
			if (opts.purge) return report;
			for (const k of report.purged.kept) keptPages.set(k.title, k.pageId);
		}
		const titles: { title: string; ns: number }[] = [];
		if (opts.only.length > 0)
			for (const title of opts.only) titles.push({ title, ns: 0 });
		else
			for (const ns of opts.namespaces)
				for (const title of await source.listPages(ns))
					titles.push({ title, ns });
		log(`${titles.length} pages to read`);

		const detected: Record<string, string> = {};
		const authorFor = new Map<string, string>();
		const resolveAuthor = (name: string | null, at: number): string => {
			const shown = name ?? "Hidden user";
			const known = authorFor.get(shown);
			if (known) return known;
			const mapped = name ? opts.userMap[name] : undefined;
			let id: string;
			if (mapped) {
				const exists = db.$client
					.query("SELECT 1 FROM users WHERE id = ?")
					.get(mapped);
				if (!exists)
					throw new Error(`--users: ${name} → ${mapped} is not a user here`);
				id = mapped;
			} else {
				id = `${prefix}${shown}`;
				db.$client
					.query(
						"INSERT OR IGNORE INTO users (id, username, created_at, last_login_at) VALUES (?, ?, ?, ?)",
					)
					.run(id, shown, at, at);
			}
			authorFor.set(shown, id);
			return id;
		};

		const images =
			opts.raw || opts.images === false || !source.images
				? null
				: createImageStore({
						db,
						filesDir,
						host,
						source: source.images,
						uploader: resolveAuthor,
						importer: importAuthor(db, importSource),
						onError: (line) => report.skipped.push(`picture ${line}`),
					});
		const convertOptions: ConvertOptions = {
			image: (name) => images?.url(name) ?? null,
		};

		for (const { title: sourceTitle, ns } of titles) {
			const page = await source.history(sourceTitle, ns);
			const title = convertTitle(page.title);
			const revs = page.revisions.filter((r) => r.body !== null);
			const last = revs.at(-1);
			if (!last || isRedirect(last.body ?? "")) {
				report.skipped.push(`${page.title}: redirect or no readable text`);
				continue;
			}

			if (opts.detectPlayers) {
				const name = infoboxPlayer(last.body ?? "", page.title);
				if (name) detected[title] = name;
			}

			if (images) {
				const names = new Set<string>();
				for (const r of revs)
					for (const n of fileNamesIn(r.body ?? "")) names.add(n);
				await images.ensure([...names]);
			}

			const prepared: {
				at: number;
				author: string;
				comment: string;
				body: string;
			}[] = [];
			for (const r of revs) {
				const at = new Date(r.timestamp).toISOString();
				let body: string;
				try {
					body = await convert(r.body ?? "", convertOptions);
				} catch (err) {
					if (err instanceof PandocMissing) throw err;
					// Keep the text rather than lose the revision: the wikitext in a code block.
					const text = r.body ?? "";
					const fence = "`".repeat(
						Math.max(
							3,
							...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1),
						),
					);
					body = `${fence}\n${text}\n${fence}`;
					const why = err instanceof Error ? err.message.split("\n")[0] : err;
					report.skipped.push(
						`${page.title} @ ${at}: could not convert, kept as wikitext (${why})`,
					);
				}
				if (body.length > MAX_PAGE_BODY) {
					report.skipped.push(
						`${page.title} @ ${at}: longer than ${MAX_PAGE_BODY} characters`,
					);
					continue;
				}
				prepared.push({
					at: r.timestamp,
					author: resolveAuthor(r.user, r.timestamp),
					comment: r.comment.slice(0, MAX_COMMENT),
					body,
				});
			}
			if (prepared.length === 0) continue;

			const outcome = db.transaction((tx) => {
				// Revisions of an earlier run are told apart by title, time and author.
				const first = prepared[0] as (typeof prepared)[number];
				const known = db.$client
					.query<{ page_id: number }, [number, string, string]>(
						"SELECT page_id FROM page_revisions WHERE created_at = ? AND author_id = ? AND title = ?",
					)
					.get(first.at, first.author, title);
				const have = new Set<number>();
				if (known)
					for (const r of db.$client
						.query<{ created_at: number }, [number]>(
							"SELECT created_at FROM page_revisions WHERE page_id = ?",
						)
						.all(known.page_id))
						have.add(r.created_at);

				let pageId =
					known?.page_id ?? keptPages.get(normalizeTitle(title)) ?? null;
				keptPages.delete(normalizeTitle(title));
				let added = 0;
				for (const r of prepared) {
					if (have.has(r.at)) continue;
					const content = {
						title,
						body: r.body,
						comment: r.comment,
						createdAt: r.at,
						importSource,
					};
					const result =
						pageId === null
							? createPage(tx, r.author, content)
							: insertPageRevision(tx, pageId, r.author, content);
					if (!result.ok) {
						if (pageId === null && added === 0) {
							const why =
								result.status === 409
									? "the title is taken"
									: result.issues.map((i) => i.message).join(" ");
							return { error: why };
						}
						report.skipped.push(
							`${page.title} @ ${new Date(r.at).toISOString()}: ${
								result.status === 409
									? "the title is taken"
									: result.issues.map((i) => i.message).join(" ")
							}`,
						);
						continue;
					}
					pageId = result.pageId;
					added++;
				}
				return { added };
			});
			if ("error" in outcome) {
				report.skipped.push(`${page.title}: ${outcome.error}`);
				continue;
			}
			if (outcome.added > 0) {
				report.pages++;
				report.revisions += outcome.added;
				log(`${page.title}: ${outcome.added} revisions`);
			}
		}

		report.images = images?.stored ?? 0;
		const mojang = opts.mojang ?? createMojang();
		const playerNames = new Map<string, string>();
		for (const [t, n] of Object.entries(detected)) playerNames.set(t, n);
		for (const [t, n] of Object.entries(opts.playerPages ?? {}))
			playerNames.set(convertTitle(t), n);

		// Players the map already has need no lookup; the others are asked from Mojang a few at a
		// time, for their UUID only. Heads and current names are filled in later by the server's
		// refresher (the rows are added as never checked).
		const playerByName = new Map<
			string,
			{ id: number; name: string; page_id: number | null } | null
		>();
		const findLocal = (name: string) =>
			db.$client
				.query<{ id: number; name: string; page_id: number | null }, [string]>(
					"SELECT id, name, page_id FROM players WHERE lower(name) = lower(?)",
				)
				.get(name);
		const unknown = new Set<string>();
		for (const name of playerNames.values()) {
			const key = name.toLowerCase();
			if (playerByName.has(key)) continue;
			const local = findLocal(name);
			playerByName.set(key, local);
			if (!local) unknown.add(name);
		}
		const lookupErrors = new Map<string, string>();
		const queue = [...unknown];
		log(`${queue.length} players to look up with Mojang`);
		await Promise.all(
			Array.from({ length: Math.min(LOOKUPS, queue.length) }, async () => {
				for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
					try {
						const found = await mojang.idByName(name);
						if (!found) continue;
						db.$client.run(
							"INSERT OR IGNORE INTO players (uuid, name, checked_at, created_at) VALUES (?, ?, 0, ?)",
							[found.uuid, found.name, Date.now()],
						);
						const row = db.$client
							.query<
								{ id: number; name: string; page_id: number | null },
								[string]
							>("SELECT id, name, page_id FROM players WHERE uuid = ?")
							.get(found.uuid);
						playerByName.set(name.toLowerCase(), row);
					} catch (err) {
						lookupErrors.set(
							name.toLowerCase(),
							err instanceof Error ? err.message : String(err),
						);
					}
				}
			}),
		);

		for (const [title, name] of playerNames) {
			const key = name.toLowerCase();
			const row = findLocal(name) ?? playerByName.get(key) ?? null;
			if (!row) {
				report.skipped.push(
					`${title}: ${lookupErrors.get(key) ?? `no Minecraft account named ${name}`}`,
				);
				continue;
			}
			const moved = movePageToPlayer(
				db,
				importAuthor(db, importSource),
				{ id: row.id, name: row.name, pageId: row.page_id },
				title,
			);
			if (!moved.ok) {
				report.skipped.push(`${title} → ${name}: ${moved.error}`);
				continue;
			}
			if (moved.save) {
				// The rename is not an edit by anyone: it takes the author and time of the last real
				// revision, so "last edited by" keeps naming who wrote the page.
				const last = db.$client
					.query<{ author_id: string; created_at: number }, [number, number]>(
						"SELECT author_id, created_at FROM page_revisions WHERE page_id = ? AND id < ? ORDER BY id DESC LIMIT 1",
					)
					.get(moved.save.pageId, moved.save.revision.id);
				db.$client.run(
					"UPDATE page_revisions SET import_source = ?, author_id = COALESCE(?, author_id), created_at = COALESCE(?, created_at) WHERE id = ?",
					[
						importSource,
						last?.author_id ?? null,
						last ? last.created_at + 1 : null,
						moved.save.revision.id,
					],
				);
				db.$client.run(
					"UPDATE page_current SET author_id = COALESCE(?, author_id), updated_at = COALESCE(?, updated_at) WHERE page_id = ?",
					[
						last?.author_id ?? null,
						last ? last.created_at + 1 : null,
						moved.save.pageId,
					],
				);
			}
			log(`${title} is now ${row.name}'s player page`);
		}

		// What each page shows now: the latest revision by time, which may be an edit made here.
		rebuildPageIndex(db);

		const main = await source.mainPage?.();
		if (main) {
			const row = db.$client
				.query<{ page_id: number }, [string]>(
					"SELECT page_id FROM page_current WHERE slug_key = ? AND deleted = 0",
				)
				.get(slugKey(slugOf(normalizeTitle(convertTitle(main)))));
			const current = db.$client
				.query<{ home_page_id: number | null }, []>(
					"SELECT home_page_id FROM map_info",
				)
				.get();
			if (row && current && (opts.home || current.home_page_id === null)) {
				db.$client.run("UPDATE map_info SET home_page_id = ?", [row.page_id]);
				log(`front page: ${main}`);
			}
		}
	} finally {
		db.$client.close();
	}
	return report;
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		args: Bun.argv.slice(2),
		allowPositionals: true,
		options: {
			data: { type: "string", default: process.env.DATA_DIR ?? "./data" },
			namespaces: { type: "string", default: "0" },
			users: { type: "string" },
			only: { type: "string", multiple: true },
			raw: { type: "boolean", default: false },
			"no-images": { type: "boolean", default: false },
			home: { type: "boolean", default: false },
			"detect-players": { type: "boolean", default: false },
			"player-pages": { type: "string" },
			purge: { type: "boolean", default: false },
			reimport: { type: "boolean", default: false },
			"dry-run": { type: "boolean", default: false },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	const site = positionals[0];
	if (values.help || !site) {
		console.log(HELP);
		process.exit(values.help ? 0 : 2);
	}
	try {
		const namespaces = (values.namespaces as string)
			.split(",")
			.map((n) => Number(n.trim()));
		if (namespaces.some((n) => !Number.isInteger(n) || n < 0))
			throw new Error("--namespaces must be a comma list of numbers");
		const userMap = values.users
			? (JSON.parse(readFileSync(values.users, "utf8")) as Record<
					string,
					string
				>)
			: {};
		if (!values.raw && !Bun.which("pandoc")) throw new PandocMissing();
		const report = await importWiki(
			{
				dataDir: values.data as string,
				site,
				namespaces,
				only: values.only ?? [],
				userMap,
				raw: values.raw as boolean,
				images: !values["no-images"],
				dryRun: values["dry-run"] as boolean,
				home: values.home as boolean,
				detectPlayers: values["detect-players"] as boolean,
				playerPages: values["player-pages"]
					? (JSON.parse(readFileSync(values["player-pages"], "utf8")) as Record<
							string,
							string
						>)
					: {},
				purge: values.purge as boolean,
				reimport: values.reimport as boolean,
				log: console.log,
			},
			liveSource(site),
		);
		if (values.purge) process.exit(0);
		console.log(
			`${values["dry-run"] ? "would import" : "imported"} ${report.revisions} revisions of ${report.pages} pages and ${report.images} pictures`,
		);
		for (const s of report.skipped) console.warn(`skipped ${s}`);
	} catch (err) {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	}
}

/** The placeholder user that the "moved to a player page" revisions are attributed to. */
function importAuthor(db: ReturnType<typeof createDb>, source: string): string {
	const id = `${source}:Importer`;
	db.$client.run(
		"INSERT OR IGNORE INTO users (id, username, created_at, last_login_at) VALUES (?, 'Importer', ?, ?)",
		[id, Date.now(), Date.now()],
	);
	return id;
}
