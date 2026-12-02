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

export function isRedirect(wikitext: string): boolean {
	return /^\s*#redirect\b/i.test(wikitext);
}

/** Characters this wiki's titles can't hold: `[ ] | # /` (and control characters). */
const BAD_TITLE_CHARS = /[[\]|#]/g;

/** A MediaWiki title as one this wiki accepts: subpages `A/B` become `A - B`. */
export function convertTitle(title: string): string {
	return title
		.replace(/_/g, " ")
		.replace(/\s*\/\s*/g, " - ")
		.replace(BAD_TITLE_CHARS, "")
		.replace(/\p{Cc}/gu, "")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Fixes up what pandoc made of a page: its links to other pages (`[text](Title "title")`)
 * become `[[Title|text]]`, and images, which can only come from the file library here, become
 * their caption in italics.
 */
export function finishMarkdown(markdown: string): string {
	let out = markdown;
	out = out.replace(
		/!\[((?:[^\]\\]|\\.)*)\]\((<[^>]*>|[^)\s]*)(?: "[^"]*")?\)/g,
		(_m, alt: string, target: string) => {
			const name = target
				.replace(/^<|>$/g, "")
				.replace(/^(File|Image):/i, "")
				.replace(/_/g, " ");
			return `*[image: ${alt || name}]*`;
		},
	);
	out = out.replace(
		/\[((?:[^\]\\]|\\.)*)\]\((<[^>]*>|[^)\s]*) "[^"]*"\)/g,
		(m, label: string, rawTarget: string) => {
			let target = rawTarget.replace(/^<|>$/g, "");
			if (/^[a-z][a-z0-9+.-]*:\/\/|^mailto:/i.test(target)) return m;
			try {
				target = decodeURIComponent(target);
			} catch {
				// not percent-encoded
			}
			const section = target.includes("#")
				? target.slice(target.indexOf("#") + 1)
				: "";
			const page = convertTitle(target.split("#")[0] ?? "");
			if (page === "") return label;
			const link = section ? `${page}#${section.replace(/_/g, " ")}` : page;
			const text = label.replace(/\\(.)/g, "$1");
			return text === page || text === link
				? `[[${link}]]`
				: `[[${link}|${text.replace(/[\]|]/g, "")}]]`;
		},
	);
	return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Converts wikitext with pandoc (which must be installed). */
export async function wikitextToMarkdown(wikitext: string): Promise<string> {
	const proc = Bun.spawn(
		["pandoc", "-f", "mediawiki", "-t", "gfm-raw_html", "--wrap=none"],
		{ stdin: new Blob([wikitext]), stdout: "pipe", stderr: "pipe" },
	);
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`pandoc failed: ${err.trim()}`);
	return finishMarkdown(out);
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
