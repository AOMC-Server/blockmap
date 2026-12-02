/** Pictures of a MediaWiki site copied into the file library's Wiki folder, for imported pages. */
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../server/src/db/client";
import { fileEntries, fileFolders } from "../../server/src/db/schema";
import {
	type FolderRow,
	findChild,
	urlOf,
	wikiFolder,
} from "../../server/src/files/library";
import {
	fileNameProblem,
	MAX_WIKI_IMAGE_BYTES,
	normalizeFileName,
	numberedFileName,
	wikiImageType,
} from "../../shared/src/files";
import type { RemoteImage } from "./mediawiki";

export type ImageSource = {
	imageInfo(names: string[]): Promise<Map<string, RemoteImage | null>>;
	download(url: string): Promise<Uint8Array>;
};

/** Downloads in flight at once. */
const DOWNLOADS = 6;

/** The folder in the wiki's folder that a site's pictures go in: `Wiki/<host>`. */
function importFolder(db: Db, userId: string, host: string): FolderRow[] {
	const top = wikiFolder(db, userId);
	const found = findChild(db, top.id, host);
	if (found?.kind === "folder") return [top, found.row];
	const folder = db
		.insert(fileFolders)
		.values({
			parentId: top.id,
			name: host,
			description: `Pictures imported with the pages of ${host}.`,
			createdBy: userId,
		})
		.returning()
		.get();
	return [top, folder];
}

/** The name a picture is stored under: the source's, made a valid library name of a type the wiki shows. */
function storedName(name: string, fromThumb: string | null): string | null {
	let n = normalizeFileName(name.replace(/[/\\]/g, "-")).trim();
	if (fromThumb) {
		const ext = /\.([a-z0-9]+)(?:\?.*)?$/i.exec(fromThumb)?.[1];
		if (ext && !n.toLowerCase().endsWith(`.${ext.toLowerCase()}`))
			n = `${n}.${ext.toLowerCase()}`;
	}
	return fileNameProblem(n) || !wikiImageType(n) ? null : n;
}

export type ImageStore = ReturnType<typeof createImageStore>;

/**
 * Copies the pictures pages show into `Wiki/<host>`, each once, and answers the address a page
 * uses for them. A picture already there (from an earlier run) is not downloaded again. Pictures
 * of a type the wiki does not show, or bigger than it takes, are copied as the source's rendering
 * (1600 pixels wide) when it has one.
 */
export function createImageStore(opts: {
	db: Db;
	/** Where the library's contents are kept (`<data>/files`). */
	filesDir: string;
	host: string;
	source: ImageSource;
	/** The user a picture is attributed to: who uploaded it there. */
	uploader: (name: string | null, at: number) => string;
	importer: string;
	onError: (line: string) => void;
}) {
	const { db, filesDir, source } = opts;
	const urls = new Map<string, string | null>();
	let chain: FolderRow[] | null = null;
	const folder = () => {
		chain ??= importFolder(db, opts.importer, opts.host);
		return chain;
	};
	let stored = 0;

	function existing(name: string): string | null {
		const c = folder();
		const n = storedName(name, null);
		const found = n ? findChild(db, c.at(-1)!.id, n) : null;
		return found?.kind === "file" ? urlOf(c, found.row.name) : null;
	}

	async function store(image: RemoteImage): Promise<string | null> {
		const tooBig = image.bytes > MAX_WIKI_IMAGE_BYTES;
		const plain = storedName(image.name, null);
		const useThumb = tooBig || plain === null;
		const url = useThumb ? image.thumbUrl : image.url;
		const name = storedName(image.name, useThumb ? image.thumbUrl : null);
		if (!url || !name) {
			opts.onError(`${image.name}: not a picture the wiki can show`);
			return null;
		}
		const bytes = await source.download(url);
		if (bytes.byteLength > MAX_WIKI_IMAGE_BYTES) {
			opts.onError(`${image.name}: larger than the wiki takes`);
			return null;
		}
		const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
		mkdirSync(filesDir, { recursive: true });
		const path = join(filesDir, hash);
		if (!existsSync(path)) {
			const tmp = `${path}.import-${process.pid}`;
			await Bun.write(tmp, bytes);
			renameSync(tmp, path);
		}
		const c = folder();
		const folderId = c.at(-1)!.id;
		let final = name;
		for (let n = 2; findChild(db, folderId, final); n++)
			final = numberedFileName(name, n);
		db.insert(fileEntries)
			.values({
				folderId,
				name: final,
				hash,
				bytes: bytes.byteLength,
				uploadedBy: opts.uploader(image.user, image.timestamp),
				createdAt: image.timestamp,
				updatedAt: image.timestamp,
			})
			.run();
		stored++;
		return urlOf(c, final);
	}

	return {
		/** The address of a picture that was copied, or null. */
		url: (name: string) => urls.get(name) ?? null,
		get stored() {
			return stored;
		},
		/** Copies the pictures named that are not copied yet. */
		async ensure(names: string[]) {
			const wanted = names.filter((n) => !urls.has(n));
			if (wanted.length === 0) return;
			const missing: string[] = [];
			for (const n of wanted) {
				const url = existing(n);
				if (url) urls.set(n, url);
				else missing.push(n);
			}
			if (missing.length === 0) return;
			let info: Map<string, RemoteImage | null>;
			try {
				info = await source.imageInfo(missing);
			} catch (err) {
				for (const n of missing) urls.set(n, null);
				opts.onError(
					`pictures ${missing.join(", ")}: ${err instanceof Error ? err.message : err}`,
				);
				return;
			}
			const queue = [...missing];
			await Promise.all(
				Array.from({ length: Math.min(DOWNLOADS, queue.length) }, async () => {
					for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
						const image = info.get(n) ?? null;
						if (!image) {
							urls.set(n, null);
							opts.onError(`${n}: no such file on the source wiki`);
							continue;
						}
						try {
							urls.set(n, await store(image));
						} catch (err) {
							urls.set(n, null);
							opts.onError(`${n}: ${err instanceof Error ? err.message : err}`);
						}
					}
				}),
			);
		},
	};
}

/**
 * Removes the pictures an import of `host` added: the `Wiki/<host>` folder with its files, and
 * the contents on disk that no other file uses. Answers how many files went.
 */
export function purgeImages(db: Db, filesDir: string, host: string): number {
	const top = db.$client
		.query<{ id: number }, []>(
			"SELECT id FROM file_folders WHERE parent_id IS NULL AND lower(name) = 'wiki'",
		)
		.get();
	if (!top) return 0;
	const folder = db.$client
		.query<{ id: number }, [number, string]>(
			"SELECT id FROM file_folders WHERE parent_id = ? AND lower(name) = lower(?)",
		)
		.get(top.id, host);
	if (!folder) return 0;
	const ids = [folder.id];
	for (let i = 0; i < ids.length; i++)
		for (const r of db.$client
			.query<{ id: number }, [number]>(
				"SELECT id FROM file_folders WHERE parent_id = ?",
			)
			.all(ids[i]!))
			ids.push(r.id);
	const list = ids.join(",");
	const files = db.$client
		.query<{ hash: string }, []>(
			`SELECT hash FROM file_entries WHERE folder_id IN (${list})`,
		)
		.all();
	db.$client.run(`DELETE FROM file_entries WHERE folder_id IN (${list})`);
	db.$client.run("DELETE FROM file_folders WHERE id = ?", [folder.id]);
	for (const { hash } of files) {
		const used = db.$client
			.query("SELECT 1 FROM file_entries WHERE hash = ? LIMIT 1")
			.get(hash);
		if (!used && /^[0-9a-f]{64}$/.test(hash))
			rmSync(join(filesDir, hash), { force: true });
	}
	return files.length;
}
