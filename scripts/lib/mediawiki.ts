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

export class PandocMissing extends Error {
	constructor() {
		super(
			"pandoc is not installed (or not on PATH): install it, or run with --raw to keep the wikitext",
		);
	}
}

async function pandoc(wikitext: string): Promise<string> {
	let proc: ReturnType<typeof Bun.spawn>;
	try {
		proc = Bun.spawn(
			["pandoc", "-f", "mediawiki", "-t", "gfm-raw_html", "--wrap=none"],
			{ stdin: new Blob([wikitext]), stdout: "pipe", stderr: "pipe" },
		);
	} catch {
		throw new PandocMissing();
	}
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout as ReadableStream).text(),
		new Response(proc.stderr as ReadableStream).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`pandoc failed: ${err.trim()}`);
	return out;
}

/** Templates that only lay out the page; they are dropped, not kept. */
const DROPPED_TEMPLATES =
	/^\{\{\s*(clear|-|toc|reflist|defaultsort:[^}]*)\s*\}\}$/i;

/** A piece of wikitext pandoc would lose or garble, held back while the rest is converted. */
export type Piece = {
	token: string;
	kind: "table" | "template";
	source: string;
};

/** At most this many pieces become spoilers; a page may have 50 directives, so the rest are plain code. */
const MAX_SPOILERS = 40;

/**
 * Cuts out the tables (`{| … |}`) and the templates (`{{…}}`) and puts a token where each was.
 * Pandoc drops templates and turns complicated tables into "[TABLE]", so these are kept as source
 * and put back by `restorePieces`. The `<noinclude>`-style tags are removed, keeping what is in them.
 */
export function extractPieces(wikitext: string): {
	text: string;
	pieces: Piece[];
} {
	const src = wikitext.replace(
		/<\/?(noinclude|includeonly|onlyinclude)>/gi,
		"",
	);
	const pieces: Piece[] = [];
	let out = "";
	let i = 0;
	const atLineStart = (n: number) => n === 0 || src[n - 1] === "\n";
	const take = (end: number, kind: Piece["kind"]) => {
		const source = src.slice(i, end);
		if (kind === "template" && DROPPED_TEMPLATES.test(source)) {
			i = end;
			return;
		}
		const token = `ZZBMPIECE${pieces.length}ZZ`;
		pieces.push({ token, kind, source });
		// A template on lines of its own is a block, so the text around it is not joined to it.
		const alone =
			kind === "template" &&
			atLineStart(i) &&
			(end >= src.length || src[end] === "\n");
		out += kind === "table" || alone ? `\n\n${token}\n\n` : token;
		i = end;
	};
	while (i < src.length) {
		if (src.startsWith("{|", i) && atLineStart(i)) {
			let depth = 0;
			let j = i;
			let end = -1;
			while (j < src.length) {
				const lineEnd = src.indexOf("\n", j);
				const line = src.slice(j, lineEnd === -1 ? src.length : lineEnd);
				if (line.startsWith("{|")) depth++;
				else if (line.startsWith("|}")) depth--;
				j = lineEnd === -1 ? src.length : lineEnd + 1;
				if (depth === 0) {
					end = j;
					break;
				}
			}
			if (end !== -1) {
				const trimmed = src.slice(i, end).replace(/\n$/, "");
				take(i + trimmed.length, "table");
				continue;
			}
		} else if (src.startsWith("{{", i) && !src.startsWith("{{{", i)) {
			let depth = 0;
			let j = i;
			let end = -1;
			while (j < src.length - 1) {
				if (src.startsWith("{{", j)) {
					depth++;
					j += 2;
				} else if (src.startsWith("}}", j)) {
					depth--;
					j += 2;
					if (depth === 0) {
						end = j;
						break;
					}
				} else j++;
			}
			if (end !== -1) {
				take(end, "template");
				continue;
			}
		}
		out += src[i];
		i++;
	}
	return { text: out, pieces };
}

const fenceFor = (text: string) =>
	"`".repeat(
		Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)),
	);

const templateName = (source: string) =>
	/^\{\{\s*([^|}\n]+)/.exec(source)?.[1]?.trim() ?? "template";

/**
 * Puts the held-back pieces back into converted Markdown: a piece on a line of its own becomes a
 * collapsed spoiler holding its wikitext in a code block, one inside a sentence becomes inline code.
 * `tables` holds the Markdown of tables that converted cleanly; those are put back as tables.
 */
export function restorePieces(
	markdown: string,
	pieces: Piece[],
	tables: Map<string, string> = new Map(),
): string {
	let out = markdown;
	let spoilers = 0;
	for (const piece of pieces) {
		const converted = tables.get(piece.token);
		const lineRe = new RegExp(`^${piece.token}$`, "m");
		if (converted !== undefined && lineRe.test(out)) {
			out = out.replace(lineRe, () => converted.trim());
			continue;
		}
		if (lineRe.test(out)) {
			const fence = fenceFor(piece.source);
			const code = `${fence}\n${piece.source}\n${fence}`;
			const title =
				piece.kind === "table"
					? "Table (wikitext)"
					: `Template: ${templateName(piece.source)}`;
			const block =
				spoilers < MAX_SPOILERS
					? `:::spoiler{title="${title.replaceAll('"', "'")}"}\n${code}\n:::`
					: code;
			spoilers++;
			out = out.replace(lineRe, () => block);
		} else {
			const flat = piece.source.replace(/\s+/g, " ").trim();
			const tick = "`".repeat(
				Math.max(1, ...[...flat.matchAll(/`+/g)].map((m) => m[0].length + 1)),
			);
			out = out.replace(piece.token, () => `${tick}${flat}${tick}`);
		}
	}
	return out;
}

/** Splits a template's source into its name and parameters, at the `|` that are not inside a link or template. */
export function parseTemplate(source: string): {
	name: string;
	named: [string, string][];
} {
	const inner = source.replace(/^\{\{/, "").replace(/\}\}$/, "");
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (let i = 0; i < inner.length; i++) {
		const two = inner.slice(i, i + 2);
		if (two === "[[" || two === "{{") {
			depth++;
			current += two;
			i++;
		} else if (two === "]]" || two === "}}") {
			depth--;
			current += two;
			i++;
		} else if (inner[i] === "|" && depth === 0) {
			parts.push(current);
			current = "";
		} else current += inner[i];
	}
	parts.push(current);
	const named: [string, string][] = [];
	for (const part of parts.slice(1)) {
		const eq = part.indexOf("=");
		const key = eq < 0 ? "" : part.slice(0, eq).trim();
		if (/^[\p{L}\p{N}_ -]+$/u.test(key))
			named.push([key, part.slice(eq + 1).trim()]);
	}
	return { name: (parts[0] ?? "").trim(), named };
}

/** One line of wikitext as this wiki's Markdown: links, bold, italics, line breaks, external links. */
export function inlineWikitext(text: string): string {
	return text
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
		.replace(/<br\s*\/?>/gi, ", ")
		.replace(/<\/?[a-z][^>]*>/gi, "")
		.replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, "")
		.replace(
			/\[\[:?([^\]|]+)(?:\|([^\]]*))?\]\]/g,
			(_m, target: string, label?: string) => {
				const [page = "", section] = target.split("#");
				const title = convertTitle(page);
				if (title === "") return label ?? "";
				const link = section ? `${title}#${section}` : title;
				return label && label !== title
					? `[[${link}|${label.replace(/[\]|]/g, "")}]]`
					: `[[${link}]]`;
			},
		)
		.replace(
			/\[((?:https?:)?\/\/[^\s\]]+)(?:\s+([^\]]*))?\]/g,
			(_m, url: string, label?: string) => (label ? `[${label}](${url})` : url),
		)
		.replace(/'''''([^']+)'''''/g, "***$1***")
		.replace(/'''([^']+)'''/g, "**$1**")
		.replace(/''([^']+)''/g, "*$1*")
		.replace(/\s*[\r\n]+\s*/g, " ")
		.trim();
}

/**
 * The front matter for an `{{Infobox …}}`: its named parameters become properties (what the wiki
 * shows as the box at the top of a page), plus `infobox: <kind>` for finding pages of one kind.
 * Null when the template is not an infobox or has nothing to show.
 */
export function infoboxFrontMatter(source: string): string | null {
	const { name, named } = parseTemplate(source);
	const kind = /^infobox[ _]*(.*)$/i.exec(name)?.[1]?.trim();
	if (kind === undefined) return null;
	const lines: string[] = [];
	const seen = new Set<string>();
	if (kind) {
		lines.push(`infobox: ${inlineWikitext(kind).toLowerCase()}`);
		seen.add("infobox");
	}
	for (const [rawKey, rawValue] of named) {
		const key = rawKey
			.toLowerCase()
			.replace(/[^a-z0-9_ -]/g, "_")
			.slice(0, 40)
			.trim();
		// `image` names a MediaWiki file, which this wiki's file library does not have.
		if (key === "" || key === "image" || seen.has(key)) continue;
		const value = inlineWikitext(rawValue);
		if (value === "") continue;
		seen.add(key);
		lines.push(`${key}: ${value}`);
	}
	return lines.length > 0 ? `---\n${lines.join("\n")}\n---\n\n` : null;
}

/** Whether pandoc's answer for a table is a plain Markdown table with nothing lost. */
function isCleanTable(source: string, markdown: string): boolean {
	return (
		/^\|/.test(markdown.trim()) &&
		!markdown.includes("[TABLE]") &&
		!/\b(row|col)span\s*=/i.test(source) &&
		!/^[*#:;]/m.test(source)
	);
}

async function convertPlain(wikitext: string): Promise<string> {
	try {
		return await pandoc(wikitext);
	} catch (err) {
		if (err instanceof PandocMissing) throw err;
		// Often an unclosed HTML tag: try again without HTML tags before giving up.
		return pandoc(wikitext.replace(/<\/?[a-z][^>]*>/gi, ""));
	}
}

/**
 * Converts wikitext with pandoc. Templates and tables that would be lost or garbled are kept as
 * wikitext in collapsed spoilers (inline code inside a sentence); simple tables are converted.
 */
export async function wikitextToMarkdown(wikitext: string): Promise<string> {
	const extracted = extractPieces(wikitext);
	let { text } = extracted;
	let { pieces } = extracted;
	// An infobox that opens the page is its front matter, not a spoiler.
	let front = "";
	const first = pieces[0];
	if (first?.kind === "template" && text.trimStart().startsWith(first.token)) {
		const fm = infoboxFrontMatter(first.source);
		if (fm) {
			front = fm;
			text = text.replace(first.token, "");
			pieces = pieces.slice(1);
		}
	}
	const tables = new Map<string, string>();
	for (const piece of pieces) {
		if (piece.kind !== "table") continue;
		try {
			const md = finishMarkdown(await pandoc(piece.source));
			if (isCleanTable(piece.source, md)) tables.set(piece.token, md);
		} catch (err) {
			if (err instanceof PandocMissing) throw err;
		}
	}
	return (
		front +
		restorePieces(finishMarkdown(await convertPlain(text)), pieces, tables)
	);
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
