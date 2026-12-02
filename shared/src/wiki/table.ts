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

export type TableModel = { rows: TableCell[][] };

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
	let row: TableCell[] = [];
	let cell: TableCell | null = null;
	const endRow = () => {
		if (row.length > 0) rows.push(row);
		row = [];
		cell = null;
	};
	for (const line of source.split("\n")) {
		const t = line.replace(/\r$/, "");
		if (/^\s*\|-+\s*$/.test(t)) {
			endRow();
			continue;
		}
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
	endRow();
	for (const r of rows) for (const c of r) c.body = c.body.trim();
	return { rows };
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
