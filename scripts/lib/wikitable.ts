/** MediaWiki tables (`{| … |}`) read into this wiki's `:::table` blocks. */
import type { TableCell } from "../../shared/src/wiki/table";

/** A cell as read from wikitext; `body` is still wikitext. */
export type MwCell = Omit<TableCell, "body"> & {
	body: string;
	width: string | null;
};

export type MwTable = {
	caption: string;
	rows: MwCell[][];
};

const CSS_COLOURS: Record<string, string> = {
	black: "#000000",
	white: "#ffffff",
	red: "#ff0000",
	green: "#008000",
	lime: "#00ff00",
	blue: "#0000ff",
	yellow: "#ffff00",
	orange: "#ffa500",
	purple: "#800080",
	pink: "#ffc0cb",
	gray: "#808080",
	grey: "#808080",
	silver: "#c0c0c0",
	gold: "#ffd700",
	brown: "#a52a2a",
	cyan: "#00ffff",
	aqua: "#00ffff",
	magenta: "#ff00ff",
	fuchsia: "#ff00ff",
	navy: "#000080",
	teal: "#008080",
	olive: "#808000",
	maroon: "#800000",
	lightgreen: "#90ee90",
	lightblue: "#add8e6",
	lightgray: "#d3d3d3",
	lightgrey: "#d3d3d3",
	lightyellow: "#ffffe0",
	lightpink: "#ffb6c1",
	darkgreen: "#006400",
	darkblue: "#00008b",
	darkred: "#8b0000",
	darkgray: "#a9a9a9",
	darkgrey: "#a9a9a9",
	salmon: "#fa8072",
	khaki: "#f0e68c",
	lavender: "#e6e6fa",
	beige: "#f5f5dc",
	tan: "#d2b48c",
	coral: "#ff7f50",
	violet: "#ee82ee",
	indigo: "#4b0082",
};

/** A CSS colour as `#rrggbb`, or null when it is not one this wiki can show. */
export function cssColour(value: string): string | null {
	const v = value
		.trim()
		.toLowerCase()
		.replace(/\s*!important$/, "");
	// A see-through colour (#rgba, #rrggbbaa) is shown as it looked on MediaWiki's white page; a
	// bare hex number is read as one too.
	const hex =
		/^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/
			.exec(v)
			?.slice(1)
			.map((d) => (d ? d + d : undefined)) ??
		/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/
			.exec(v)
			?.slice(1);
	if (hex) {
		const alpha = hex[3] === undefined ? 1 : Number.parseInt(hex[3], 16) / 255;
		return `#${hex
			.slice(0, 3)
			.map((h) =>
				Math.round(Number.parseInt(h ?? "0", 16) * alpha + 255 * (1 - alpha))
					.toString(16)
					.padStart(2, "0"),
			)
			.join("")}`;
	}
	const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(v);
	if (rgb)
		return `#${[rgb[1], rgb[2], rgb[3]]
			.map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0"))
			.join("")}`;
	return CSS_COLOURS[v] ?? null;
}

type Attrs = {
	colspan: number;
	rowspan: number;
	bg: string | null;
	align: TableCell["align"];
	valign: TableCell["valign"];
	width: string | null;
};

const ATTR = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gi;

/** The attributes of a cell or row that this wiki keeps: spans, colour, alignment, width. */
export function readAttributes(text: string): Attrs {
	const out: Attrs = {
		colspan: 1,
		rowspan: 1,
		bg: null,
		align: null,
		valign: null,
		width: null,
	};
	const span = (v: string, max: number) => {
		const n = Number.parseInt(v, 10);
		return Number.isFinite(n) ? Math.min(Math.max(n, 1), max) : 1;
	};
	const align = (v: string): Attrs["align"] => {
		const a = v.trim().toLowerCase();
		return a === "left" || a === "center" || a === "right" ? a : null;
	};
	const valign = (v: string): Attrs["valign"] => {
		const a = v.trim().toLowerCase();
		return a === "top" || a === "middle" || a === "bottom" ? a : null;
	};
	const width = (v: string) => {
		const m = /^\s*(\d{1,4})\s*(px|%)?\s*$/i.exec(v);
		return m ? `${m[1]}${m[2]?.toLowerCase() ?? "px"}` : null;
	};
	for (const m of text.matchAll(ATTR)) {
		const key = (m[1] ?? "").toLowerCase();
		const value = m[2] ?? m[3] ?? m[4] ?? "";
		switch (key) {
			case "colspan":
				out.colspan = span(value, 20);
				break;
			case "rowspan":
				out.rowspan = span(value, 100);
				break;
			case "bgcolor":
				out.bg = cssColour(value) ?? out.bg;
				break;
			case "align":
				out.align = align(value) ?? out.align;
				break;
			case "valign":
				out.valign = valign(value) ?? out.valign;
				break;
			case "width":
				out.width = width(value) ?? out.width;
				break;
			case "style":
				for (const decl of value.split(";")) {
					const colon = decl.indexOf(":");
					if (colon < 0) continue;
					const prop = decl.slice(0, colon).trim().toLowerCase();
					const v = decl.slice(colon + 1).trim();
					if (prop === "background" || prop === "background-color") {
						const colour = cssColour(v.split(/\s+/)[0] ?? "");
						if (colour) out.bg = colour;
					} else if (prop === "text-align") out.align = align(v) ?? out.align;
					else if (prop === "vertical-align")
						out.valign = valign(v) ?? out.valign;
					else if (prop === "width") out.width = width(v) ?? out.width;
				}
				break;
		}
	}
	return out;
}

/**
 * Splits `text` at `sep`, but not inside `[[…]]`, `{{…}}` or `-{…}-`, so a link's `|` or a
 * template's parameters stay whole.
 */
export function splitOutside(text: string, sep: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const two = text.slice(i, i + 2);
		if (two === "[[" || two === "{{") {
			depth++;
			i++;
		} else if ((two === "]]" || two === "}}") && depth > 0) {
			depth--;
			i++;
		} else if (depth === 0 && text.startsWith(sep, i)) {
			parts.push(text.slice(start, i));
			i += sep.length - 1;
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

/** `attrs | content`: what is before the first single `|` outside links and templates is attributes. */
function splitCell(text: string): { attrs: string; body: string } {
	const parts = splitOutside(text, "|");
	if (parts.length < 2) return { attrs: "", body: text };
	const [attrs = "", ...rest] = parts;
	// `a || b` was split already; an empty part here means a stray `||`, which is content.
	if (rest[0] === "" && rest.length > 1) return { attrs: "", body: text };
	return { attrs, body: rest.join("|") };
}

/**
 * Reads a MediaWiki table: `{|`, `|+` caption, `|-` rows (whose colour the cells take), `|` and
 * `!` cells (`||`, and `!!` or `||` on header lines, for several on a line), attributes before a
 * single `|`, and lines that continue a cell. A table inside a cell stays in that cell's wikitext.
 * Null when it is not a table.
 */
export function parseMwTable(source: string): MwTable | null {
	const lines = source.replace(/\r/g, "").split("\n");
	if (!/^\s*\{\|/.test(lines[0] ?? "")) return null;
	const rows: MwCell[][] = [];
	let row: MwCell[] = [];
	let rowAttrs = readAttributes("");
	let cell: MwCell | null = null;
	let caption = "";
	let inCaption = false;
	let nested = 0;

	const endRow = () => {
		if (row.length > 0) rows.push(row);
		row = [];
		cell = null;
	};
	const addCell = (header: boolean, text: string) => {
		const { attrs, body } = splitCell(text);
		const a = readAttributes(attrs);
		cell = {
			header,
			colspan: a.colspan,
			rowspan: a.rowspan,
			bg: a.bg ?? rowAttrs.bg,
			align: a.align ?? rowAttrs.align,
			valign: a.valign ?? rowAttrs.valign,
			width: a.width,
			body: body.trim(),
		};
		row.push(cell);
	};

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const t = line.trimStart();
		if (nested > 0) {
			if (t.startsWith("{|")) nested++;
			else if (t.startsWith("|}")) nested--;
			if (cell) (cell as MwCell).body += `\n${line}`;
			continue;
		}
		if (t.startsWith("{|")) {
			nested = 1;
			if (cell) (cell as MwCell).body += `\n${line}`;
			continue;
		}
		if (t.startsWith("|}")) break;
		if (t.startsWith("|+")) {
			const { body } = splitCell(t.slice(2));
			caption = body.trim();
			inCaption = true;
			continue;
		}
		if (t.startsWith("|-")) {
			endRow();
			rowAttrs = readAttributes(t.slice(2));
			inCaption = false;
			continue;
		}
		if (t.startsWith("!")) {
			inCaption = false;
			for (const part of splitOutside(t.slice(1), "!!").flatMap((p) =>
				splitOutside(p, "||"),
			))
				addCell(true, part);
			continue;
		}
		if (t.startsWith("|")) {
			inCaption = false;
			for (const part of splitOutside(t.slice(1), "||")) addCell(false, part);
			continue;
		}
		if (inCaption) caption += ` ${t}`;
		else if (cell) (cell as MwCell).body += `\n${line}`;
	}
	endRow();
	if (rows.length === 0) return null;
	for (const r of rows) for (const c of r) c.body = c.body.trim();
	return { caption: caption.trim(), rows };
}

/** Whether a table needs a `:::table` block: merged cells, colours, alignment or cells of several lines. */
export function needsRichTable(table: MwTable): boolean {
	return table.rows.some((r) =>
		r.some(
			(c) =>
				c.colspan > 1 ||
				c.rowspan > 1 ||
				c.bg !== null ||
				c.align !== null ||
				c.valign !== null ||
				c.body.includes("\n") ||
				/\{\||\[\[\s*(file|image)\s*:/i.test(c.body),
		),
	);
}

/** The column widths of a table when every cell of its first row gives one (and spans one column). */
export function columnWidths(table: MwTable): string {
	const first = table.rows[0] ?? [];
	if (
		first.length === 0 ||
		first.some((c) => c.colspan !== 1 || c.width === null)
	)
		return "";
	return first.map((c) => c.width).join(",");
}

/**
 * A cell's Markdown as lines of a `:::table` body. Only the cell's first line is read for `||`
 * and attributes, so a first line with a `|` in it moves to the next line; a later line that
 * starts with `|` or `!` would start a new cell, so it is pushed off the start by a zero-width space.
 */
export function cellText(markdown: string): string {
	const lines = markdown
		.split("\n")
		.map((line, i) =>
			i > 0 && /^\s*[|!]/.test(line) ? `\u200b${line}` : line,
		);
	const text = lines.join("\n");
	return lines[0]?.includes("|")
		? `\n${/^\s*[|!]/.test(text) ? "\u200b" : ""}${text}`
		: text;
}
