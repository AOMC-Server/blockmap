import { DYE_HEX } from "../colors";

/** One cell of a `:::table` block; `body` is Markdown. */
export type TableCell = {
	header: boolean;
	colspan: number;
	rowspan: number;
	/** A dye name or `#rrggbb`. */
	bg: string | null;
	align: "left" | "center" | "right" | null;
	valign: "top" | "middle" | "bottom" | null;
	body: string;
};

export type TableModel = {
	rows: TableCell[][];
	/** Where each row starts in the source it was read from (not written by `writeTableBody`). */
	starts?: number[];
};

const MAX_COLSPAN = 20;
const MAX_ROWSPAN = 100;
const ATTRS = /^\s*(?:[a-z]+=(?:"[^"]*"|[^\s"|]+)\s*)+$/;
const ATTR = /([a-z]+)=(?:"([^"]*)"|([^\s"|]+))/g;
const HEX = /^#[0-9a-f]{6}$/i;

export const isTableColour = (v: string): boolean =>
	HEX.test(v) || Object.hasOwn(DYE_HEX, v.toLowerCase());

const span = (v: string | undefined, max: number) => {
	const n = Number.parseInt(v ?? "", 10);
	return Number.isFinite(n) ? Math.min(Math.max(n, 1), max) : 1;
};

function newCell(header: boolean, attrs: string, body: string): TableCell {
	const cell: TableCell = {
		header,
		colspan: 1,
		rowspan: 1,
		bg: null,
		align: null,
		valign: null,
		body,
	};
	for (const m of attrs.matchAll(ATTR)) {
		const v = m[2] ?? m[3] ?? "";
		switch (m[1]) {
			case "colspan":
				cell.colspan = span(v, MAX_COLSPAN);
				break;
			case "rowspan":
				cell.rowspan = span(v, MAX_ROWSPAN);
				break;
			case "bg":
				if (isTableColour(v)) cell.bg = v.toLowerCase();
				break;
			case "align":
				if (v === "left" || v === "center" || v === "right") cell.align = v;
				break;
			case "valign":
				if (v === "top" || v === "middle" || v === "bottom") cell.valign = v;
				break;
		}
	}
	return cell;
}

/** `attrs | content` when what comes before the first single bar is attributes; else all content. */
function splitCell(text: string): { attrs: string; body: string } {
	const bar = text.search(/(?<!\|)\|(?!\|)/);
	if (bar > 0 && ATTRS.test(text.slice(0, bar))) {
		return { attrs: text.slice(0, bar), body: text.slice(bar + 1) };
	}
	return { attrs: "", body: text };
}

/**
 * The body of a `:::table`: `|-` starts a new row, `| cell` and `! header cell` start cells
 * (`||` / `!!` for several on one line), a cell may begin with attributes (`colspan=2 bg=gold |`),
 * and lines that start no cell continue the previous one.
 */
export function parseTableBody(source: string): TableModel {
	const rows: TableCell[][] = [];
	const starts: number[] = [];
	let row: TableCell[] = [];
	let cell: TableCell | null = null;
	let pos = 0;
	let rowStart = 0;
	// A row made only of cells spanned from above is empty, and still a row.
	const endRow = (final: boolean) => {
		if (row.length > 0 || (!final && rows.length > 0)) {
			rows.push(row);
			starts.push(rowStart);
		}
		row = [];
		cell = null;
	};
	for (const line of source.split("\n")) {
		const t = line.replace(/\r$/, "");
		const at = pos;
		pos += line.length + 1;
		if (/^\s*\|-+\s*$/.test(t)) {
			endRow(false);
			rowStart = at;
			continue;
		}
		if (row.length === 0 && /^\s*[|!]/.test(t) && rows.length === 0)
			rowStart = at;
		const m = /^\s*([|!])(.*)$/.exec(t);
		if (m) {
			const header = m[1] === "!";
			const parts = (m[2] ?? "").split(header ? "!!" : "||");
			for (const part of parts) {
				const { attrs, body } = splitCell(part);
				cell = newCell(header, attrs, body.trim());
				row.push(cell);
			}
			continue;
		}
		if (cell) (cell as TableCell).body += `\n${t}`;
	}
	endRow(true);
	for (const r of rows) for (const c of r) c.body = c.body.trim();
	return { rows, starts };
}

function attrsOf(c: TableCell): string {
	const out: string[] = [];
	if (c.colspan > 1) out.push(`colspan=${c.colspan}`);
	if (c.rowspan > 1) out.push(`rowspan=${c.rowspan}`);
	if (c.bg) out.push(`bg=${c.bg}`);
	if (c.align) out.push(`align=${c.align}`);
	if (c.valign) out.push(`valign=${c.valign}`);
	return out.join(" ");
}

/** The body text of a table; the inverse of `parseTableBody`. */
export function writeTableBody(model: TableModel): string {
	return model.rows
		.map((row) =>
			row
				.map((c) => {
					const attrs = attrsOf(c);
					const lead = c.header ? "!" : "|";
					return `${lead}${attrs ? ` ${attrs} |` : ""} ${c.body}`.trimEnd();
				})
				.join("\n"),
		)
		.join("\n|-\n");
}

export type TableBlock = {
	caption: string;
	widths: string;
	model: TableModel;
};

/** A whole `:::table` block as source, its fence one colon longer than any block inside it. */
export function writeTable(table: TableBlock): string {
	const body = writeTableBody(table.model);
	let longest = 2;
	for (const m of body.matchAll(/^\s*(:{3,})/gm))
		longest = Math.max(longest, (m[1] ?? "").length);
	const fence = ":".repeat(longest + 1);
	const caption = table.caption.trim().replace(/[[\]\n]/g, " ");
	const widths = table.widths.trim().replace(/["\n]/g, "");
	return `${fence}table${caption ? `[${caption}]` : ""}${widths ? `{widths="${widths}"}` : ""}\n${body}\n${fence}`;
}

export type FoundTable = { from: number; to: number; table: TableBlock };

/** The `:::table` blocks in `text`, in order, with the ranges they cover. */
export function findTables(text: string): FoundTable[] {
	const open = /^(:{3,})table(?:\[([^\]\n]*)\])?(?:\{([^}\n]*)\})?[ \t]*$/gm;
	const found: FoundTable[] = [];
	let after = 0;
	for (const m of text.matchAll(open)) {
		const from = m.index ?? 0;
		if (from < after) continue;
		const colons = (m[1] ?? "").length;
		const bodyStart = Math.min(text.length, from + m[0].length + 1);
		const close = new RegExp(`^:{${colons},}[ \\t]*$`, "m").exec(
			text.slice(bodyStart),
		);
		const bodyEnd = close ? bodyStart + close.index : text.length;
		const to = close ? bodyEnd + close[0].length : text.length;
		after = to;
		found.push({
			from,
			to,
			table: {
				caption: m[2] ?? "",
				widths: /widths="([^"]*)"/.exec(m[3] ?? "")?.[1] ?? "",
				model: parseTableBody(text.slice(bodyStart, bodyEnd)),
			},
		});
	}
	return found;
}

/** The `:::table` block that contains `pos` in `text`. */
export function findTable(text: string, pos: number): FoundTable | null {
	return findTables(text).find((t) => pos >= t.from && pos <= t.to) ?? null;
}
