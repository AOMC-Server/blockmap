/**
 * MediaWiki wikitext turned into this wiki's Markdown. Pandoc does the prose; what it would lose
 * or garble is cut out first and put back by hand: tables (as `:::table` blocks, or Markdown
 * tables when they are plain), pictures (from the file library, when they were imported),
 * galleries, an opening infobox (as front matter) and other templates (as wikitext).
 */
import { writeTable } from "../../shared/src/wiki/table";
import {
	cellText,
	columnWidths,
	type MwTable,
	needsRichTable,
	parseMwTable,
	splitOutside,
} from "./wikitable";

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

/** A file's name as MediaWiki keys it: spaces for underscores, the first letter in capitals. */
export function normalizeFileTitle(name: string): string {
	const t = name
		.replace(/^\s*:?\s*(file|image)\s*:/i, "")
		.replace(/[_\s]+/g, " ")
		.trim();
	try {
		const decoded = decodeURIComponent(t);
		return decoded.charAt(0).toUpperCase() + decoded.slice(1);
	} catch {
		return t.charAt(0).toUpperCase() + t.slice(1);
	}
}

export type ConvertOptions = {
	/** The file library address of a MediaWiki file, or null when it was not imported. */
	image?: (name: string) => string | null;
};

/**
 * Fixes up what pandoc made of a page: its links to other pages (`[text](Title "title")`)
 * become `[[Title|text]]`, and pictures it found itself (not imported) become their caption.
 */
export function finishMarkdown(markdown: string): string {
	let out = markdown;
	out = out.replace(
		/!\[((?:[^\]\\]|\\.)*)\]\((<[^>]*>|[^)\s]*)(?: "[^"]*")?\)/g,
		(m, alt: string, target: string) => {
			if (target.replace(/^</, "").startsWith("/files/")) return m;
			const name = target
				.replace(/^<|>$/g, "")
				.replace(/^(File|Image):/i, "")
				.replace(/_/g, " ");
			return `*[image: ${alt || name}]*`;
		},
	);
	out = out.replace(
		/(?<!!)\[((?:[^\]\\]|\\.)*)\]\((<[^>]*>|[^)\s]*) "[^"]*"\)/g,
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

async function convertPlain(wikitext: string): Promise<string> {
	try {
		return await pandoc(wikitext);
	} catch (err) {
		if (err instanceof PandocMissing) throw err;
		// Often an unclosed HTML tag: try again without HTML tags before giving up.
		return pandoc(wikitext.replace(/<\/?[a-z][^>]*>/gi, ""));
	}
}

/** Templates that only lay out the page; they are dropped, not kept. */
const DROPPED_TEMPLATES =
	/^\{\{\s*(clear|-|toc|reflist|lowercase title|lowercase|displaytitle:[^}]*|defaultsort:[^}]*)\s*\}\}$/i;

/** A piece of wikitext pandoc would lose or garble, held back while the rest is converted. */
export type Piece = {
	token: string;
	kind: "table" | "template" | "image" | "gallery";
	source: string;
	/** Stands on lines of its own (a block), rather than inside a sentence. */
	block: boolean;
};

/** Tokens are unique across nested conversions, so one never takes another's place. */
let tokenCount = 0;

const FILE_LINK = /^\[\[\s*(file|image)\s*:/i;

/** The `]]` that closes the `[[` at `i`, counting links inside it (a caption may hold some). */
function closeOfLink(src: string, i: number): number {
	let depth = 0;
	for (let j = i; j < src.length - 1; j++) {
		if (src.startsWith("[[", j)) {
			depth++;
			j++;
		} else if (src.startsWith("]]", j)) {
			depth--;
			j++;
			if (depth === 0) return j + 1;
		} else if (src[j] === "\n" && src[j + 1] === "\n") return -1;
	}
	return -1;
}

/**
 * Cuts out tables (`{| … |}`), templates (`{{…}}`), pictures (`[[File:…]]`) and galleries and
 * puts a token where each was, on lines of its own when it is a block. `<noinclude>`-style tags
 * and behaviour switches (`__NOTOC__`) are removed, keeping what the tags hold.
 */
export function extractPieces(wikitext: string): {
	text: string;
	pieces: Piece[];
} {
	const src = wikitext
		.replace(/<\/?(noinclude|includeonly|onlyinclude)>/gi, "")
		.replace(/__[A-Z]+__/g, "")
		// pandoc makes footnotes of the <ref>s by itself
		.replace(/<references\s*\/>/gi, "");
	const pieces: Piece[] = [];
	let out = "";
	let i = 0;
	const atLineStart = (n: number) => n === 0 || src[n - 1] === "\n";
	const take = (end: number, kind: Piece["kind"], forceBlock = false) => {
		const source = src.slice(i, end);
		if (kind === "template" && DROPPED_TEMPLATES.test(source)) {
			i = end;
			return;
		}
		const token = `ZZBMPIECE${tokenCount++}ZZ`;
		const alone = atLineStart(i) && (end >= src.length || src[end] === "\n");
		const block = kind === "table" || kind === "gallery" || forceBlock || alone;
		pieces.push({ token, kind, source, block });
		out += block ? `\n\n${token}\n\n` : token;
		i = end;
		// Text after a block on the same line starts a paragraph, not preformatted text.
		if (block) while (src[i] === " " || src[i] === "\t") i++;
	};
	while (i < src.length) {
		if (src.startsWith("{|", i) && atLineStart(i)) {
			let depth = 0;
			let j = i;
			let end = -1;
			while (j < src.length) {
				const lineEnd = src.indexOf("\n", j);
				const line = src
					.slice(j, lineEnd === -1 ? src.length : lineEnd)
					.trimStart();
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
		} else if (
			src.startsWith("[[", i) &&
			FILE_LINK.test(src.slice(i, i + 12))
		) {
			const end = closeOfLink(src, i);
			if (end !== -1) {
				const options = parseFileLink(src.slice(i, end));
				take(end, "image", options.frame);
				continue;
			}
		} else if (/^<gallery\b/i.test(src.slice(i, i + 9))) {
			const close = /<\/gallery\s*>/i.exec(src.slice(i));
			if (close) {
				take(i + close.index + close[0].length, "gallery");
				continue;
			}
		}
		out += src[i];
		i++;
	}
	return { text: out, pieces };
}

export type FileLink = {
	name: string;
	/** A thumbnail or framed picture: shown as a figure with its caption. */
	frame: boolean;
	width: string | null;
	align: "left" | "right" | "center" | null;
	alt: string | null;
	caption: string;
};

/** Reads `[[File:Name.png|thumb|200px|left|alt=…|Caption]]`. */
export function parseFileLink(source: string): FileLink {
	const inner = source.replace(/^\[\[/, "").replace(/\]\]$/, "");
	const [target = "", ...options] = splitOutside(inner, "|");
	const link: FileLink = {
		name: normalizeFileTitle(target),
		frame: false,
		width: null,
		align: null,
		alt: null,
		caption: "",
	};
	let none = false;
	for (const raw of options) {
		const o = raw.trim();
		const lower = o.toLowerCase();
		if (/^(thumb|thumbnail|frame|framed)$/.test(lower)) link.frame = true;
		else if (/^(left|right|center|centre)$/.test(lower))
			link.align = lower === "centre" ? "center" : (lower as FileLink["align"]);
		else if (lower === "none") none = true;
		else if (/^\d*(x\d+)?\s*px$/.test(lower)) {
			const w = /^(\d+)/.exec(lower)?.[1];
			if (w) link.width = `${Math.min(Number(w), 2000)}px`;
		} else if (lower.startsWith("alt=")) link.alt = o.slice(4).trim();
		else if (
			/^(frameless|border|upright(=.*)?|link=.*|page=.*|class=.*|lang=.*|baseline|sub|super|top|text-top|middle|bottom|text-bottom)$/.test(
				lower,
			)
		) {
			// how MediaWiki draws it; nothing this wiki has
		} else if (o !== "") link.caption = o;
	}
	if (link.frame && !link.align && !none) link.align = "right";
	if (link.frame && !link.width) link.width = "220px";
	return link;
}

/** Wikitext as plain words, for a caption or alt text: links become their labels, markup goes. */
function plainText(text: string): string {
	return text
		.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
		.replace(/<[^>]+>/g, "")
		.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
		.replace(/\[(?:https?:)?\/\/\S+\s+([^\]]*)\]/g, "$1")
		.replace(/'{2,}/g, "")
		.replace(/\{\{[^}]*\}\}/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** A picture in Markdown, with its options: `![alt](<url> "caption"){width=… align=…}`. */
function pictureMarkdown(
	link: FileLink,
	url: string,
	block: boolean,
	extra: { width?: string } = {},
): string {
	const caption = plainText(link.caption);
	const alt = (link.alt ?? (caption || link.name.replace(/\.[^.]+$/, "")))
		.replace(/[[\]\n]/g, " ")
		.trim();
	const title =
		block && link.frame && caption ? ` "${caption.replaceAll('"', "'")}"` : "";
	const options: string[] = [];
	const width = extra.width ?? link.width;
	if (width) options.push(`width=${width}`);
	if (block && link.align) options.push(`align=${link.align}`);
	return `![${alt}](<${url}>${title})${options.length > 0 ? `{${options.join(" ")}}` : ""}`;
}

const missingPicture = (link: FileLink) =>
	`*[image: ${plainText(link.caption) || link.name}]*`;

function galleryMarkdown(source: string, opts: ConvertOptions): string {
	const body = source
		.replace(/^<gallery[^>]*>/i, "")
		.replace(/<\/gallery\s*>$/i, "");
	const items: string[] = [];
	for (const line of body.split("\n")) {
		if (line.trim() === "") continue;
		const link = parseFileLink(
			`[[${/^\s*(file|image)\s*:/i.test(line) ? "" : "File:"}${line.trim()}]]`,
		);
		const url = opts.image?.(link.name) ?? null;
		items.push(
			url
				? pictureMarkdown(link, url, false, { width: "180px" })
				: missingPicture(link),
		);
	}
	return items.join(" ");
}

const fenceFor = (text: string) =>
	"`".repeat(
		Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)),
	);

const inlineCode = (text: string) => {
	const flat = text.replace(/\s+/g, " ").trim();
	const tick = "`".repeat(
		Math.max(1, ...[...flat.matchAll(/`+/g)].map((m) => m[0].length + 1)),
	);
	const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
	return `${tick}${pad}${flat}${pad}${tick}`;
};

const templateName = (source: string) =>
	/^\{\{\s*([^|}\n]+)/.exec(source)?.[1]?.trim() ?? "template";

/** Splits a template's source into its name and parameters, at the `|` that are not inside a link or template. */
export function parseTemplate(source: string): {
	name: string;
	named: [string, string][];
} {
	const inner = source.replace(/^\{\{/, "").replace(/\}\}$/, "");
	const parts = splitOutside(inner, "|");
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

/** The file an infobox's `image` names: `Name.png`, or a `[[File:…]]` link. */
function infoboxImageName(value: string): string | null {
	const v = value.trim();
	if (v === "") return null;
	const link = /^\[\[\s*(?:file|image)\s*:([^|\]]+)/i.exec(v);
	if (link) return normalizeFileTitle(link[1] ?? "");
	if (/[[\]{}<>|]/.test(v)) return null;
	return normalizeFileTitle(v);
}

/**
 * The front matter for an `{{Infobox …}}`: its named parameters become properties (what the wiki
 * shows as the box at the top of a page), plus `infobox: <kind>` for finding pages of one kind. Its
 * `image` becomes the page's picture when the file was imported. Null when the template is not an
 * infobox or has nothing to show.
 */
export function infoboxFrontMatter(
	source: string,
	opts: ConvertOptions = {},
): string | null {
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
		if (key === "" || seen.has(key)) continue;
		let value: string;
		if (key === "image") {
			const file = infoboxImageName(rawValue);
			const url = file ? (opts.image?.(file) ?? null) : null;
			if (!url) continue;
			value = url;
		} else value = inlineWikitext(rawValue);
		if (value === "") continue;
		seen.add(key);
		lines.push(`${key}: ${value}`);
	}
	return lines.length > 0 ? `---\n${lines.join("\n")}\n---\n\n` : null;
}

/** The files a page's wikitext shows: pictures, gallery items and an infobox's `image`. */
export function fileNamesIn(wikitext: string): string[] {
	const names = new Set<string>();
	for (const m of wikitext.matchAll(/\[\[\s*(?:file|image)\s*:([^|\]\n]+)/gi))
		names.add(normalizeFileTitle(m[1] ?? ""));
	for (const g of wikitext.matchAll(/<gallery[^>]*>([\s\S]*?)<\/gallery\s*>/gi))
		for (const line of (g[1] ?? "").split("\n")) {
			const name = line.split("|")[0]?.trim();
			if (name) names.add(normalizeFileTitle(name));
		}
	for (const m of wikitext.matchAll(/\|\s*image\s*=\s*([^|}\n]+)/gi)) {
		const name = infoboxImageName(m[1] ?? "");
		if (name) names.add(name);
	}
	names.delete("");
	return [...names];
}

/** A page may hold 50 directives; tables and spoilers stop being blocks a little before that. */
const DIRECTIVE_BUDGET = 45;

type Context = {
	opts: ConvertOptions;
	/** Converting the content of a table cell: no blocks that a cell can't hold. */
	cell: boolean;
	budget: { left: number };
};

/** Whether pandoc's answer for a table is a plain Markdown table with nothing lost. */
function isCleanPipeTable(markdown: string): boolean {
	return /^\|/.test(markdown.trim()) && !markdown.includes("[TABLE]");
}

/** A table inside a table cell can't be a table here: its rows become a list. */
function flatTable(table: MwTable): string {
	return table.rows
		.map(
			(row) =>
				`- ${row
					.map((c) => inlineWikitext(c.body.replace(/\{\|[\s\S]*?\|\}/g, "")))
					.filter((t) => t !== "")
					.join(" · ")}`,
		)
		.join("\n");
}

/** Several pieces of wikitext converted as cell content, with one run of pandoc. */
async function convertCells(bodies: string[], ctx: Context): Promise<string[]> {
	if (bodies.length === 0) return [];
	const cellCtx: Context = { ...ctx, cell: true };
	const marker = (i: number) => `ZZBMCELL${i}ZZ`;
	const joined = bodies.map((b, i) => `${marker(i)}\n\n${b}`).join("\n\n");
	const md = await convert(joined, cellCtx);
	const parts = md.split(/^ZZBMCELL(\d+)ZZ$/m);
	const out: string[] = [];
	for (let k = 1; k < parts.length; k += 2)
		out[Number(parts[k])] = (parts[k + 1] ?? "").trim();
	if (bodies.every((_, i) => out[i] !== undefined)) return out;
	// Something swallowed a marker: convert the cells one by one.
	return Promise.all(bodies.map((b) => convert(b, cellCtx)));
}

async function tableMarkdown(
	piece: Piece,
	ctx: Context,
): Promise<string | null> {
	const table = parseMwTable(piece.source);
	if (!table) return null;
	if (ctx.cell) return flatTable(table);
	if (!needsRichTable(table)) {
		try {
			const md = finishMarkdown(await pandoc(piece.source));
			if (isCleanPipeTable(md)) return md;
		} catch (err) {
			if (err instanceof PandocMissing) throw err;
		}
	}
	if (ctx.budget.left <= 0) return null;
	ctx.budget.left--;
	const cells = table.rows.flat();
	const converted = await convertCells(
		cells.map((c) => c.body),
		ctx,
	);
	const bodies = new Map(cells.map((c, i) => [c, converted[i] ?? ""]));
	return writeTable({
		caption: plainText(table.caption),
		widths: columnWidths(table),
		model: {
			rows: table.rows.map((row) =>
				row.map((c) => ({
					header: c.header,
					colspan: c.colspan,
					rowspan: c.rowspan,
					bg: c.bg,
					align: c.align,
					valign: c.valign,
					body: cellText(bodies.get(c) ?? ""),
				})),
			),
		},
	});
}

async function restore(
	markdown: string,
	pieces: Piece[],
	ctx: Context,
): Promise<string> {
	let out = markdown;
	for (const piece of pieces) {
		const lineRe = new RegExp(`^${piece.token}$`, "m");
		const onLine = lineRe.test(out);
		let replacement: string | null = null;
		if (piece.kind === "image") {
			const link = parseFileLink(piece.source);
			const url = ctx.opts.image?.(link.name) ?? null;
			replacement = url
				? pictureMarkdown(link, url, onLine && !ctx.cell)
				: missingPicture(link);
		} else if (piece.kind === "gallery") {
			replacement = galleryMarkdown(piece.source, ctx.opts);
		} else if (piece.kind === "table" && onLine) {
			replacement = await tableMarkdown(piece, ctx);
		}
		if (replacement === null) {
			if (onLine && !ctx.cell) {
				const fence = fenceFor(piece.source);
				const code = `${fence}\n${piece.source}\n${fence}`;
				const title =
					piece.kind === "table"
						? "Table (wikitext)"
						: `Template: ${templateName(piece.source)}`;
				if (ctx.budget.left > 0) {
					ctx.budget.left--;
					replacement = `:::spoiler{title="${title.replaceAll('"', "'")}"}\n${code}\n:::`;
				} else replacement = code;
			} else replacement = inlineCode(piece.source);
		}
		const value = replacement;
		out = onLine
			? out.replace(lineRe, () => value)
			: out.replace(piece.token, () => value);
	}
	return out;
}

async function convert(wikitext: string, ctx: Context): Promise<string> {
	const extracted = extractPieces(wikitext);
	let { text } = extracted;
	let { pieces } = extracted;
	// An infobox at the top of the page (after other templates at most) is its front matter.
	let front = "";
	if (!ctx.cell) {
		for (const piece of pieces) {
			if (piece.kind !== "template") break;
			const before = text.slice(0, text.indexOf(piece.token));
			if (before.replace(/ZZBMPIECE\d+ZZ|\s/g, "") !== "") break;
			const fm = infoboxFrontMatter(piece.source, ctx.opts);
			if (fm) {
				front = fm;
				text = text.replace(piece.token, "");
				pieces = pieces.filter((p) => p !== piece);
				break;
			}
		}
	}
	const md = finishMarkdown(await convertPlain(text));
	return (
		front + (await restore(md, pieces, ctx)).replace(/\n{3,}/g, "\n\n").trim()
	);
}

/** Converts a page's wikitext to Markdown (pandoc must be installed). */
export function wikitextToMarkdown(
	wikitext: string,
	opts: ConvertOptions = {},
): Promise<string> {
	return convert(wikitext, {
		opts,
		cell: false,
		budget: { left: DIRECTIVE_BUDGET },
	});
}
