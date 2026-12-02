/** Reading a MediaWiki (Miraheze) site through its API, and turning its wikitext into this wiki's Markdown. */

export type SourceRevision = {
	/** Milliseconds since the epoch. */
	timestamp: number;
	/** null when the editor's name was hidden. */
	user: string | null;
	comment: string;
	/** null when the text was hidden. */
	body: string | null;
};

export type SourcePage = {
	title: string;
	namespace: number;
	revisions: SourceRevision[];
};

export * from "./wikitext";

const USER_AGENT = "blockmap-importer/1 (wiki import)";

export function apiUrl(site: string): string {
	const base = new URL(site);
	// Miraheze serves the API at /w/api.php; other installs may use /api.php.
	return base.pathname.endsWith(".php")
		? base.toString()
		: new URL("/w/api.php", base).toString();
}

type Json = Record<string, unknown>;

export async function apiGet(
	api: string,
	params: Record<string, string>,
	fetcher: typeof fetch = fetch,
): Promise<Json> {
	const url = new URL(api);
	for (const [k, v] of Object.entries({
		format: "json",
		formatversion: "2",
		...params,
	}))
		url.searchParams.set(k, v);
	for (let attempt = 0; ; attempt++) {
		const res = await fetcher(url, { headers: { "user-agent": USER_AGENT } });
		if ((res.status === 429 || res.status >= 500) && attempt < 6) {
			const wait = Number(res.headers.get("retry-after")) || 2 ** attempt;
			await new Promise((r) => setTimeout(r, wait * 1000));
			continue;
		}
		if (!res.ok) throw new Error(`${url.origin}: HTTP ${res.status}`);
		const json = (await res.json()) as Json;
		if (json.error) throw new Error(`MediaWiki: ${JSON.stringify(json.error)}`);
		return json;
	}
}

/** Follows `continue` until the query is exhausted; yields each response. */
async function* paged(
	api: string,
	params: Record<string, string>,
	fetcher?: typeof fetch,
): AsyncGenerator<Json> {
	let cont: Record<string, string> = {};
	for (;;) {
		const json = await apiGet(api, { ...params, ...cont }, fetcher);
		yield json;
		if (!json.continue) return;
		cont = json.continue as Record<string, string>;
	}
}

export async function listPages(
	api: string,
	namespace: number,
	fetcher?: typeof fetch,
): Promise<string[]> {
	const titles: string[] = [];
	for await (const json of paged(
		api,
		{
			action: "query",
			list: "allpages",
			apnamespace: String(namespace),
			aplimit: "max",
		},
		fetcher,
	)) {
		const list = (json.query as { allpages: { title: string }[] }).allpages;
		for (const p of list) titles.push(p.title);
	}
	return titles;
}

/** The title of the site's main page, or null. */
export async function fetchMainPage(
	api: string,
	fetcher?: typeof fetch,
): Promise<string | null> {
	const json = await apiGet(
		api,
		{ action: "query", meta: "siteinfo", siprop: "general" },
		fetcher,
	);
	const general = (json.query as { general?: { mainpage?: string } }).general;
	return general?.mainpage ?? null;
}

type ApiRevision = {
	timestamp: string;
	user?: string;
	userhidden?: boolean;
	comment?: string;
	commenthidden?: boolean;
	texthidden?: boolean;
	slots?: { main?: { content?: string; texthidden?: boolean } };
};

/** Every revision of a page, oldest first. */
export async function fetchHistory(
	api: string,
	title: string,
	namespace: number,
	fetcher?: typeof fetch,
): Promise<SourcePage> {
	const revisions: SourceRevision[] = [];
	for await (const json of paged(
		api,
		{
			action: "query",
			prop: "revisions",
			titles: title,
			rvprop: "timestamp|user|comment|content",
			rvslots: "main",
			rvdir: "newer",
			rvlimit: "50",
		},
		fetcher,
	)) {
		const page = (json.query as { pages: { revisions?: ApiRevision[] }[] })
			.pages[0];
		for (const r of page?.revisions ?? []) {
			const main = r.slots?.main;
			const hidden = r.texthidden || main?.texthidden;
			revisions.push({
				timestamp: Date.parse(r.timestamp),
				user: r.userhidden ? null : (r.user ?? null),
				comment: r.commenthidden ? "" : (r.comment ?? ""),
				body: hidden ? null : (main?.content ?? null),
			});
		}
	}
	return { title, namespace, revisions };
}

/**
 * The player an infobox page is about, or null when it is not a player page: wikitext with a
 * `{{Infobox player …}}` template, named by its `username` field (else by the page's title).
 */
export function infoboxPlayer(wikitext: string, title: string): string | null {
	if (!/\{\{\s*Infobox[ _]player\b/i.test(wikitext)) return null;
	const name = /\|\s*username\s*=\s*([^\n|}]+)/i.exec(wikitext)?.[1]?.trim();
	return name || title;
}

/** A file of the source wiki, as its API describes it. */
export type RemoteImage = {
	/** The name as MediaWiki keys it (no `File:`). */
	name: string;
	url: string;
	/** A smaller rendering (and a PNG for pictures browsers can't show here), when there is one. */
	thumbUrl: string | null;
	bytes: number;
	/** Milliseconds since the epoch. */
	timestamp: number;
	user: string | null;
};

/** What the source wiki knows of files, by name; null for those it does not have. */
export async function fetchImageInfo(
	api: string,
	names: string[],
	fetcher?: typeof fetch,
): Promise<Map<string, RemoteImage | null>> {
	const out = new Map<string, RemoteImage | null>();
	for (let i = 0; i < names.length; i += 50) {
		const batch = names.slice(i, i + 50);
		const json = await apiGet(
			api,
			{
				action: "query",
				prop: "imageinfo",
				iiprop: "url|size|timestamp|user",
				iiurlwidth: "1600",
				redirects: "1",
				titles: batch.map((n) => `File:${n}`).join("|"),
			},
			fetcher,
		);
		const query = json.query as {
			normalized?: { from: string; to: string }[];
			redirects?: { from: string; to: string }[];
			pages?: {
				title: string;
				missing?: boolean;
				imageinfo?: {
					url: string;
					thumburl?: string;
					size: number;
					timestamp: string;
					user?: string;
				}[];
			}[];
		};
		const follow = (title: string) => {
			let t = title;
			for (const step of [query.normalized ?? [], query.redirects ?? []])
				t = step.find((s) => s.from === t)?.to ?? t;
			return t;
		};
		const byTitle = new Map((query.pages ?? []).map((p) => [p.title, p]));
		for (const name of batch) {
			const page = byTitle.get(follow(`File:${name}`));
			const info = page?.imageinfo?.[0];
			out.set(
				name,
				!page || page.missing || !info
					? null
					: {
							name,
							url: info.url,
							thumbUrl:
								info.thumburl && info.thumburl !== info.url
									? info.thumburl
									: null,
							bytes: info.size,
							timestamp: Date.parse(info.timestamp),
							user: info.user ?? null,
						},
			);
		}
	}
	return out;
}

/** Downloads a file of the source wiki. */
export async function download(url: string): Promise<Uint8Array> {
	for (let attempt = 0; ; attempt++) {
		const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
		if ((res.status === 429 || res.status >= 500) && attempt < 4) {
			await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
			continue;
		}
		if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
		return new Uint8Array(await res.arrayBuffer());
	}
}
