/**
 * Writes what the editor inserts: directive source for the blocks, and pictures from the file
 * library. Pure, so the output can be checked by reading it back with the shared parser.
 */
import {
	DEFAULT_DIRECTIVE_COLUMNS,
	type DirectiveColumn,
} from "@blockmap/shared/wikiApi";

/**
 * An attribute value in double quotes. Quotes and ampersands are written as character references,
 * which the parser reads back (inside quotes a backslash is just a backslash).
 */
export const attributeValue = (value: string): string =>
	`"${value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;

/** `::name{key="value" …}` (a leaf block). Empty values are left out. */
export function leafSource(
	name: string,
	attributes: Readonly<Record<string, string>>,
): string {
	const pairs = Object.entries(attributes).filter(([, v]) => v !== "");
	const attrs =
		pairs.length === 0
			? ""
			: `{${pairs.map(([k, v]) => `${k}=${attributeValue(v)}`).join(" ")}}`;
	return `::${name}${attrs}`;
}

/** The data blocks the builder writes, with what each one edits. */
export type DataBlock =
	| {
			name: "features";
			filter: string;
			columns: readonly DirectiveColumn[];
			sort: DirectiveColumn;
	  }
	| { name: "pages"; filter: string; sort: "title" | "updated" }
	| { name: "map"; filter: string };

export const DATA_BLOCK_DEFAULTS = {
	features: {
		columns: DEFAULT_DIRECTIVE_COLUMNS,
		sort: "name",
	},
	pages: { sort: "title" },
} as const;

/**
 * The attributes a data block is written with. Defaults are left out, so the source reads as what
 * the block shows; the same attributes ask the server for the block's data.
 */
export function dataBlockAttributes(block: DataBlock): Record<string, string> {
	const attrs: Record<string, string> = {};
	const filter = block.filter.trim();
	if (filter !== "") attrs.filter = filter;
	if (block.name === "features") {
		const defaults = DATA_BLOCK_DEFAULTS.features.columns;
		const columns = block.columns.join(",");
		if (columns !== defaults.join(",")) attrs.columns = columns;
		if (block.sort !== DATA_BLOCK_DEFAULTS.features.sort)
			attrs.sort = block.sort;
	}
	if (block.name === "pages" && block.sort !== DATA_BLOCK_DEFAULTS.pages.sort)
		attrs.sort = block.sort;
	return attrs;
}

export const dataBlockSource = (block: DataBlock): string =>
	leafSource(block.name, dataBlockAttributes(block));

/** Columns in the order the table shows them, whichever order they were ticked in. */
export function orderColumns(
	all: readonly DirectiveColumn[],
	picked: readonly DirectiveColumn[],
): DirectiveColumn[] {
	return all.filter((c) => picked.includes(c));
}

const PERCENT = /%[0-9A-Fa-f]{2}/;

/**
 * A path in the file library, as an image needs it: `/files/<folders>/<name>`. Accepts the path
 * with or without the leading `/files`, and a name with spaces. Null when it can't be a library
 * file (empty, a folder, or an address on another site).
 */
export function libraryPicturePath(input: string): string | null {
	let text = input.trim();
	if (text === "" || /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith("//"))
		return null;
	if (!text.startsWith("/")) text = `/${text}`;
	if (!text.startsWith("/files/")) text = `/files${text}`;
	const cut = text.indexOf("?");
	const path = cut === -1 ? text : text.slice(0, cut);
	const query = cut === -1 ? "" : text.slice(cut);
	const names = path.slice("/files/".length);
	if (names === "" || names.endsWith("/")) return null;
	const encoded = names
		.split("/")
		.map((segment) => {
			const plain = PERCENT.test(segment) ? safeDecode(segment) : segment;
			return encodeURIComponent(plain).replace(
				/[()]/g,
				(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
			);
		})
		.join("/");
	return `/files/${encoded}${query}`;
}

function safeDecode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** `![alt](url)`, with the alt text kept to one line and free of brackets. */
export const pictureSource = (url: string, alt: string): string =>
	`![${alt.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim()}](${url})`;
