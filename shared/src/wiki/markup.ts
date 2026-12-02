/**
 * Wiki page markup: CommonMark with GitHub tables, strikethrough, footnotes and autolinks,
 * generic directives (`:name[x]{a=b}`, `::name`, `:::name`), `[[wiki links]]` and a front matter
 * block of properties. Raw HTML is not interpreted; it stays text.
 *
 * One parser for server and client: everything (rendering, summaries, links, search text)
 * works from the tree `parseBody` returns.
 */
import GithubSlugger from "github-slugger";
import type {
	Heading,
	Nodes,
	Parent,
	PhrasingContent,
	Root,
	RootContent,
	Text,
} from "mdast";
import {
	directiveFromMarkdown,
	type TextDirective,
} from "mdast-util-directive";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString as nodeText } from "mdast-util-to-string";
import { directive } from "micromark-extension-directive";
import { gfm } from "micromark-extension-gfm";
import { MAX_TITLE } from "./limits";
import { parseTableBody, type TableCell } from "./table";
import { slugKey, slugOf, splitPlayerUuid } from "./title";

/**
 * `[[Target#Section|label]]`. `slug` is "" for a link to the same page (`[[#Section]]`). `uuid` is
 * set for `[[Player:Name?uuid=…]]`: the player it means, whatever they are called now.
 */
export interface WikiLink extends Parent {
	type: "wikiLink";
	slug: string;
	section: string | null;
	uuid: string | null;
	children: Text[];
}

/** A `:::table` block: rows of cells whose content is Markdown. */
export interface WikiTable extends Parent {
	type: "wikiTable";
	caption: string | null;
	widths: string[] | null;
	children: WikiTableRow[];
}
export interface WikiTableRow extends Parent {
	type: "wikiTableRow";
	children: WikiTableCell[];
}
export interface WikiTableCell extends Parent, Omit<TableCell, "body"> {
	type: "wikiTableCell";
}

declare module "mdast" {
	interface RootContentMap {
		wikiLink: WikiLink;
		wikiTable: WikiTable;
		wikiTableRow: WikiTableRow;
		wikiTableCell: WikiTableCell;
	}
	interface PhrasingContentMap {
		wikiLink: WikiLink;
	}
	interface HeadingData {
		/** The section anchor. */
		id?: string;
	}
	interface ImageData {
		/** From `{width=… align=…}` right after the image. */
		picture?: PictureOptions;
	}
}

/** How a picture is shown: `![alt](src "caption"){width=300 align=right}`. */
export type PictureOptions = {
	/** A CSS width: pixels (`300px`) or a share of the column (`50%`). */
	width?: string;
	align?: "left" | "right" | "center";
};

const PICTURE_ATTRS = /^\{([^{}\n]*)\}/;
const ATTR = /([a-z]+)=(?:"([^"]*)"|([^\s"}]+))/g;

/** The options in the text of a `{…}` after an image; null when it isn't one (then it stays text). */
export function pictureOptions(inner: string): PictureOptions | null {
	const out: PictureOptions = {};
	let rest = inner;
	for (const m of inner.matchAll(ATTR)) {
		const key = m[1];
		const value = (m[2] ?? m[3] ?? "").trim();
		rest = rest.replace(m[0], "");
		if (key === "width") {
			const w = /^(\d{1,4})(px|%)?$/.exec(value);
			if (!w) return null;
			const n = Number(w[1]);
			out.width =
				w[2] === "%" ? `${Math.min(n, 100)}%` : `${Math.min(n, 2000)}px`;
		} else if (key === "align") {
			if (value !== "left" && value !== "right" && value !== "center")
				return null;
			out.align = value;
		} else return null;
	}
	return rest.trim() === "" ? out : null;
}

/** Reads `{…}` options written right after images, and takes them out of the text. */
function pictureAttributes(parent: Parent) {
	const children = parent.children as RootContent[];
	for (let i = 0; i < children.length; i++) {
		const child = children[i]!;
		if ("children" in child) pictureAttributes(child);
		const next = children[i + 1];
		if (child.type !== "image" || next?.type !== "text") continue;
		const m = PICTURE_ATTRS.exec(next.value);
		const options = m ? pictureOptions(m[1]!) : null;
		if (!m || !options) continue;
		child.data = { ...child.data, picture: options };
		next.value = next.value.slice(m[0].length);
		if (next.value === "") children.splice(i + 1, 1);
	}
}

export type Section = { anchor: string; title: string; depth: number };

export type PageLink = {
	slug: string;
	section: string | null;
	/** Only for a link to a player's page that names the player by UUID. */
	uuid?: string;
};

export type ParsedBody = {
	properties: Record<string, string>;
	/** The body without its front matter. */
	tree: Root;
	sections: Section[];
	/** Markdown source of the first paragraph before the first heading. */
	summary: string;
	links: PageLink[];
	/** Plain text for full-text search. */
	text: string;
	directiveCount: number;
};

const PROPERTY_KEY = /^[a-z0-9_ -]{1,40}$/;
const DIRECTIVES = new Set([
	"containerDirective",
	"leafDirective",
	"textDirective",
]);
const BLOCK_PARENTS = new Set([
	"root",
	"blockquote",
	"list",
	"listItem",
	"table",
	"wikiTable",
	"wikiTableCell",
	"footnoteDefinition",
	"containerDirective",
]);

type FrontMatter = { properties: Record<string, string>; rest: string };

function frontMatter(body: string): FrontMatter | null {
	const open = /^---[ \t]*\r?\n/.exec(body);
	if (!open) return null;
	const properties: Record<string, string> = {};
	let count = 0;
	let pos = open[0].length;
	while (pos <= body.length) {
		const nl = body.indexOf("\n", pos);
		const end = nl === -1 ? body.length : nl;
		const line = body.slice(pos, end).replace(/\r$/, "");
		if (/^---[ \t]*$/.test(line)) {
			return count > 0 ? { properties, rest: body.slice(end + 1) } : null;
		}
		if (line.trim() !== "") {
			const colon = line.indexOf(":");
			if (colon < 0) return null;
			const key = line.slice(0, colon).trim().toLowerCase();
			if (!PROPERTY_KEY.test(key) || key === "__proto__") return null;
			properties[key] = line.slice(colon + 1).trim();
			count++;
		}
		if (nl === -1) return null;
		pos = nl + 1;
	}
	return null;
}

/** A property value read as a comma-separated list. */
export function propertyValues(value: string): string[] {
	return value
		.split(",")
		.map((v) => v.trim())
		.filter((v) => v !== "");
}

function clean(text: string): string {
	return text.replace(/[\s_]+/g, " ").trim();
}

function toWikiLink(inner: string): WikiLink | null {
	const bar = inner.indexOf("|");
	const written = bar < 0 ? inner : inner.slice(0, bar);
	const given = bar < 0 ? "" : clean(inner.slice(bar + 1));
	const at = written.indexOf("#");
	// `Player:Name?uuid=…` before any `#section`.
	const named = splitPlayerUuid(at < 0 ? written : written.slice(0, at));
	const target = at < 0 ? named.title : named.title + written.slice(at);
	const uuid = named.uuid;
	const hash = target.indexOf("#");
	const title = clean(hash < 0 ? target : target.slice(0, hash));
	const sectionText = hash < 0 ? "" : clean(target.slice(hash + 1));
	if (title === "" && sectionText === "") return null;
	if (title.length > MAX_TITLE || /\p{Cc}/u.test(title)) return null;
	const section = sectionText ? new GithubSlugger().slug(sectionText) : null;
	// A player's page reads as their name: [[Player:Steve_01]] shows "Steve_01".
	const player = /^player:\s*(.+)$/i.exec(
		target.slice(0, hash < 0 ? undefined : hash).trim(),
	);
	const shown = player ? (player[1] ?? "").trim() : title;
	const fallback =
		title === ""
			? sectionText
			: sectionText
				? `${shown} § ${sectionText}`
				: shown;
	return {
		type: "wikiLink",
		slug: title === "" ? "" : slugOf(title),
		section,
		uuid,
		children: [{ type: "text", value: given || fallback }],
	};
}

function splitWikiLinks(value: string): PhrasingContent[] | null {
	const re = /\[\[([^[\]\n]+)\]\]/g;
	const out: PhrasingContent[] = [];
	let last = 0;
	let found = false;
	const text = (to: number) => {
		if (to > last) out.push({ type: "text", value: value.slice(last, to) });
	};
	for (const m of value.matchAll(re)) {
		const link = toWikiLink(m[1]!);
		if (!link) continue;
		text(m.index);
		out.push(link);
		last = m.index + m[0].length;
		found = true;
	}
	if (!found) return null;
	text(value.length);
	return out;
}

function linkify(parent: Parent) {
	const children: RootContent[] = [];
	for (const child of parent.children as RootContent[]) {
		if (child.type === "text") {
			const pieces = splitWikiLinks(child.value);
			if (pieces) children.push(...pieces);
			else children.push(child);
			continue;
		}
		if (
			"children" in child &&
			child.type !== "link" &&
			child.type !== "linkReference" &&
			child.type !== "wikiLink"
		) {
			linkify(child);
		}
		children.push(child);
	}
	parent.children = children as typeof parent.children;
}

function walk(node: Nodes, visit: (node: Nodes) => void) {
	visit(node);
	if ("children" in node) {
		for (const child of node.children as Nodes[]) walk(child, visit);
	}
}

const CUSTOM_ANCHOR = /\s*\{#([^\s{}]+)\}\s*$/;

function annotateHeadings(tree: Root): Section[] {
	const slugger = new GithubSlugger();
	const sections: Section[] = [];
	walk(tree, (node) => {
		if (node.type !== "heading") return;
		const heading: Heading = node;
		if (heading.depth < 2) heading.depth = 2;
		const last = heading.children.at(-1);
		let custom: string | null = null;
		if (last?.type === "text") {
			const m = CUSTOM_ANCHOR.exec(last.value);
			if (m) {
				custom = m[1]!;
				last.value = last.value.slice(0, m.index);
				if (last.value === "") heading.children.pop();
			}
		}
		const title = nodeText(heading).trim();
		const anchor = slugger.slug(custom ?? (title || "section"));
		heading.data = { ...heading.data, id: anchor };
		sections.push({ anchor, title, depth: heading.depth });
	});
	return sections;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u;

/**
 * Text directives that are prose, not markup: `Note:this`, `12:30`, `see:here`, or a bare `:smile`
 * with neither label nor attributes. They keep their source text.
 */
function isProse(node: TextDirective, source: string): boolean {
	const { start, end } = node.position ?? {};
	if (start?.offset === undefined || end?.offset === undefined) return false;
	const before = [...source.slice(Math.max(0, start.offset - 2), start.offset)];
	const preceded = WORD_CHAR.test(before.at(-1) ?? "");
	return preceded || slice(source, node) === `:${node.name}`;
}

function literalProse(parent: Parent, source: string) {
	const children: RootContent[] = [];
	for (const child of parent.children as RootContent[]) {
		if ("children" in child) literalProse(child, source);
		const node: RootContent =
			child.type === "textDirective" && isProse(child, source)
				? {
						type: "text",
						value: slice(source, child),
						position: child.position,
					}
				: child;
		const last = children.at(-1);
		if (node.type === "text" && last?.type === "text") {
			last.value += node.value;
			if (last.position && node.position) last.position.end = node.position.end;
			continue;
		}
		children.push(node);
	}
	parent.children = children as typeof parent.children;
}

/** The text between the opening and closing fence of a container directive, and its first line. */
function containerParts(source: string, node: RootContent) {
	const lines = slice(source, node).split("\n");
	const first = lines[0] ?? "";
	const last = lines.at(-1) ?? "";
	const closed = lines.length > 1 && /^\s*:{3,}\s*$/.test(last);
	return { first, body: lines.slice(1, closed ? -1 : undefined).join("\n") };
}

/**
 * The cells of the last text parsed, by their source. Editing a page parses it again and again,
 * and a big table's cells are most of the work; most of them have not changed. Only the last
 * parse's cells are kept.
 */
let lastCells = new Map<string, RootContent[]>();
let theseCells = new Map<string, RootContent[]>();

function cellContent(
	text: string,
	footnotes: string,
	depth: number,
): RootContent[] {
	// Only a cell that refers to a footnote needs them.
	const source =
		footnotes === "" || !text.includes("[^") ? text : `${text}\n\n${footnotes}`;
	const known = theseCells.get(source) ?? lastCells.get(source);
	if (known) {
		theseCells.set(source, known);
		return known;
	}
	const content = parseTree(source, depth + 1).children.filter(
		(c) => c.type !== "footnoteDefinition",
	);
	theseCells.set(source, content);
	return content;
}

/**
 * `footnotes` are the page's footnote definitions as source: a cell is parsed on its own, so a
 * reference in it needs them to be a reference at all.
 */
function tableTransform(
	parent: Parent,
	source: string,
	depth: number,
	footnotes: string,
) {
	const children = parent.children as RootContent[];
	for (let i = 0; i < children.length; i++) {
		const child = children[i] as RootContent;
		if (child.type === "containerDirective" && child.name === "table") {
			if (depth > 0) {
				children[i] = { type: "paragraph", children: [] };
				continue;
			}
			const { first, body } = containerParts(source, child);
			const caption = /^:+table\[([^\]]*)\]/.exec(first)?.[1]?.trim() || null;
			const widths = child.attributes?.widths
				? child.attributes.widths
						.split(",")
						.map((w) => w.trim())
						.filter((w) => /^\d{1,3}(?:\.\d+)?%$/.test(w))
				: [];
			const model = parseTableBody(body);
			const bodyStart = (child.position?.start.offset ?? 0) + first.length + 1;
			// Where a row starts in the page (its line and column are not worked out).
			const rowPosition = (r: number) => {
				const offset = bodyStart + (model.starts?.[r] ?? 0);
				const point = { line: 0, column: 0, offset };
				return { start: point, end: point };
			};
			children[i] = {
				type: "wikiTable",
				caption,
				widths: widths.length > 0 ? widths : null,
				position: child.position,
				children: model.rows.map((row, r) => ({
					type: "wikiTableRow",
					position: rowPosition(r),
					children: row.map(({ body: text, ...cell }) => ({
						type: "wikiTableCell",
						...cell,
						children: cellContent(text, footnotes, depth),
					})),
				})),
			} as WikiTable;
		} else if ("children" in child) {
			tableTransform(child, source, depth, footnotes);
		}
	}
}

// Made once: a page with a big table parses every cell on its own.
const MARKDOWN_OPTIONS = {
	extensions: [
		gfm(),
		directive(),
		{ disable: { null: ["htmlFlow", "htmlText"] } },
	],
	mdastExtensions: [gfmFromMarkdown(), directiveFromMarkdown()],
};

function parseTree(source: string, depth = 0): Root {
	const tree = fromMarkdown(source, MARKDOWN_OPTIONS);
	literalProse(tree, source);
	pictureAttributes(tree);
	linkify(tree);
	const footnotes =
		depth > 0
			? ""
			: tree.children
					.filter((c) => c.type === "footnoteDefinition")
					.map((c) => slice(source, c))
					.join("\n\n");
	tableTransform(tree, source, depth, footnotes);
	return tree;
}

function slice(source: string, node: RootContent): string {
	const { start, end } = node.position ?? {};
	if (start?.offset === undefined || end?.offset === undefined) return "";
	return source.slice(start.offset, end.offset);
}

function wikiPath(url: string): PageLink | null {
	const m = /^\/wiki\/([^?#]+)(?:\?[^#]*)?(?:#(.*))?$/.exec(url);
	if (!m) return null;
	try {
		const slug = slugOf(decodeURIComponent(m[1]!));
		const section = m[2] ? decodeURIComponent(m[2]) : null;
		if (!slug) return null;
		const uuid = splitPlayerUuid(
			`${slug}${/\?[^#]*/.exec(url)?.[0] ?? ""}`,
		).uuid;
		return uuid ? { slug, section, uuid } : { slug, section };
	} catch {
		return null;
	}
}

function extractLinks(tree: Root): PageLink[] {
	const links: PageLink[] = [];
	const seen = new Set<string>();
	walk(tree, (node) => {
		let link: PageLink | null = null;
		if (node.type === "wikiLink") {
			if (node.slug)
				link = node.uuid
					? { slug: node.slug, section: node.section, uuid: node.uuid }
					: { slug: node.slug, section: node.section };
		} else if (node.type === "link" || node.type === "definition") {
			link = wikiPath(node.url);
		}
		if (!link || slugKey(link.slug).startsWith("special:")) return;
		const key = `${slugKey(link.slug)}#${link.section ?? ""}`;
		if (seen.has(key)) return;
		seen.add(key);
		links.push(link);
	});
	return links;
}

function textOf(node: Nodes): string {
	switch (node.type) {
		case "text":
		case "inlineCode":
		case "code":
			return node.value;
		case "break":
			return "\n";
		case "image":
		case "imageReference":
			return node.alt ?? "";
		case "tableRow":
		case "wikiTableRow":
			return node.children.map(textOf).join(" ");
	}
	if (!("children" in node)) return "";
	const parts = (node.children as Nodes[]).map(textOf);
	return BLOCK_PARENTS.has(node.type)
		? parts.filter((p) => p !== "").join("\n")
		: parts.join("");
}

export function parseBody(body: string): ParsedBody {
	const fm = frontMatter(body);
	const properties = fm?.properties ?? {};
	const source = fm?.rest ?? body;
	theseCells = new Map();
	const tree = parseTree(source);
	lastCells = theseCells;
	const sections = annotateHeadings(tree);

	let summary = "";
	for (const node of tree.children) {
		if (node.type === "heading") break;
		if (isProseParagraph(node)) {
			summary = slice(source, node);
			break;
		}
	}

	let directiveCount = 0;
	walk(tree, (node) => {
		if (DIRECTIVES.has(node.type) || node.type === "wikiTable")
			directiveCount++;
	});

	return {
		properties,
		tree,
		sections,
		summary,
		links: extractLinks(tree),
		text: [...Object.values(properties), textOf(tree)]
			.filter((p) => p !== "")
			.join("\n"),
		directiveCount,
	};
}

/** Markdown source of the first paragraph under a heading, up to the next heading of the same or a higher level. */
export function sectionSummary(body: string, anchor: string): string {
	const source = frontMatter(body)?.rest ?? body;
	const tree = parseTree(source);
	annotateHeadings(tree);
	const nodes = tree.children;
	const at = nodes.findIndex(
		(n) => n.type === "heading" && n.data?.id === anchor,
	);
	const heading = nodes[at];
	if (heading?.type !== "heading") return "";
	for (const node of nodes.slice(at + 1)) {
		if (node.type === "heading" && node.depth <= heading.depth) break;
		if (isProseParagraph(node)) return slice(source, node);
	}
	return "";
}

/** A paragraph with words in it: a summary is never one that is only pictures. */
function isProseParagraph(node: RootContent): boolean {
	if (node.type !== "paragraph") return false;
	let words = false;
	const visit = (n: Nodes) => {
		if (words || n.type === "image" || n.type === "imageReference") return;
		if (n.type === "text" || n.type === "inlineCode") {
			if (n.value.trim() !== "") words = true;
			return;
		}
		if ("children" in n) for (const c of n.children as Nodes[]) visit(c);
	};
	visit(node);
	return words;
}

/** A snippet of markdown as one line of plain text. Wiki links become their labels. */
export function plainText(markdown: string): string {
	return textOf(parseTree(markdown)).replace(/\s+/g, " ").trim();
}

export function hasSection(parsed: ParsedBody, anchor: string): boolean {
	return parsed.sections.some((s) => s.anchor === anchor);
}
