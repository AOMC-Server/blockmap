/**
 * The editor's toolbar as pure text transforms: each takes the source and its selection and gives
 * the new source and selection. The editor applies the difference as one edit, so the browser's
 * undo still works. Offsets are into `text`; `end` is never before `start`.
 */

import { type PictureLook, pictureSource } from "./blocks";

export type Sel = { text: string; start: number; end: number };

/** One replaced run of text: from `from` to `to` becomes `insert`. */
export type Edit = { from: number; to: number; insert: string };

export const selectedText = (s: Sel): string => s.text.slice(s.start, s.end);

/** The smallest edit that turns `before` into `after` (null when they are the same). */
export function diffEdit(before: string, after: string): Edit | null {
	if (before === after) return null;
	const max = Math.min(before.length, after.length);
	let start = 0;
	while (start < max && before[start] === after[start]) start++;
	let endBefore = before.length;
	let endAfter = after.length;
	while (
		endBefore > start &&
		endAfter > start &&
		before[endBefore - 1] === after[endAfter - 1]
	) {
		endBefore--;
		endAfter--;
	}
	return { from: start, to: endBefore, insert: after.slice(start, endAfter) };
}

const lineStart = (text: string, at: number): number =>
	at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;

const lineEnd = (text: string, at: number): number => {
	const nl = text.indexOf("\n", at);
	return nl === -1 ? text.length : nl;
};

const clamp = (n: number, lo: number, hi: number) =>
	Math.min(Math.max(n, lo), hi);

/** Replaces `start`…`end` with `insert`; the selection is the given range of the result. */
function splice(
	s: Sel,
	start: number,
	end: number,
	insert: string,
	selStart: number,
	selEnd: number = selStart,
): Sel {
	return {
		text: s.text.slice(0, start) + insert + s.text.slice(end),
		start: selStart,
		end: selEnd,
	};
}

/**
 * Wraps the selection in `open` and `close`, or takes them away when the selection already has
 * them around it. Without a selection the placeholder is inserted and selected, ready to type over.
 */
export function wrapInline(
	s: Sel,
	open: string,
	close: string,
	placeholder: string,
): Sel {
	const { text, start, end } = s;
	const inner = selectedText(s);
	if (
		start >= open.length &&
		text.slice(start - open.length, start) === open &&
		text.slice(end, end + close.length) === close
	) {
		return splice(
			s,
			start - open.length,
			end + close.length,
			inner,
			start - open.length,
			end - open.length,
		);
	}
	const content = inner === "" ? placeholder : inner;
	const from = start + open.length;
	return splice(
		s,
		start,
		end,
		`${open}${content}${close}`,
		from,
		from + content.length,
	);
}

export const bold = (s: Sel): Sel => wrapInline(s, "**", "**", "bold text");

export const italic = (s: Sel): Sel => wrapInline(s, "*", "*", "italic text");

/** `[text](https://)`: the text is the selection, or "link text" (selected). The address is selected when there was text. */
export function link(s: Sel): Sel {
	const { start, end } = s;
	const inner = selectedText(s);
	const label = inner === "" ? "link text" : inner;
	const md = `[${label}](https://)`;
	if (inner === "")
		return splice(s, start, end, md, start + 1, start + 1 + label.length);
	const url = start + label.length + 3;
	return splice(s, start, end, md, url, url + "https://".length);
}

/** `[[Title]]`, or `[[Title|selected text]]` when the selection is a label of its own. */
export function wikiLink(s: Sel, title: string, label?: string): Sel {
	const shown = (label ?? selectedText(s)).trim();
	const usable = shown !== "" && shown !== title && !/[[\]|\n]/.test(shown);
	const md = usable ? `[[${title}|${shown}]]` : `[[${title}]]`;
	return splice(s, s.start, s.end, md, s.start + md.length);
}

/** The caret at the start of the selection, which is kept: a block or a picture goes in before the text. */
export const atCaret = (s: Sel): Sel => ({ ...s, end: s.start });

/** `![alt](url)` (with its caption and options) at the caret. */
export function image(
	s: Sel,
	url: string,
	alt: string,
	look: PictureLook = {},
): Sel {
	return insertInline(s, pictureSource(url, alt, look));
}

/** Text put in at the caret, within the line (a `:count`, say); the caret after it. */
export function insertInline(s: Sel, text: string): Sel {
	const at = atCaret(s);
	return splice(at, at.start, at.end, text, at.start + text.length);
}

/**
 * Starts each line of the selection with `prefix` (a list or a quote), or takes it away when every
 * line has it already. The lines stay selected.
 */
export function prefixLines(s: Sel, prefix: string): Sel {
	const { text, start } = s;
	const from = lineStart(text, start);
	const at = s.end > s.start && text[s.end - 1] === "\n" ? s.end - 1 : s.end;
	const to = lineEnd(text, Math.max(at, start));
	const lines = text.slice(from, to).split("\n");
	const removing = lines.every((l) => l.startsWith(prefix));
	const out = lines
		.map((l) => (removing ? l.slice(prefix.length) : prefix + l))
		.join("\n");
	return splice(s, from, to, out, from, from + out.length);
}

/**
 * Cycles the heading of the line the caret is on: text, then a second-level heading, then a
 * third-level one, then text again.
 */
export function heading(s: Sel): Sel {
	const { text, start, end } = s;
	const from = lineStart(text, start);
	const to = lineEnd(text, start);
	const line = text.slice(from, to);
	const m = /^(#{1,6}) /.exec(line);
	const rest = m ? line.slice(m[0].length) : line;
	const prefix = !m ? "## " : m[1] === "##" ? "### " : "";
	const delta = prefix.length - (m ? m[0].length : 0);
	const place = (n: number) =>
		clamp(n + delta, from, from + prefix.length + rest.length);
	return splice(s, from, to, prefix + rest, place(start), place(end));
}

/**
 * Puts `block` on lines of its own: a blank line before and after it where there is text. It
 * replaces the selection (pass `atCaret` to keep it). `select` (offsets into the block) is
 * selected afterwards; otherwise the caret goes after the block.
 */
export function insertBlock(
	s: Sel,
	block: string,
	select?: readonly [number, number],
): Sel {
	const before = s.text.slice(0, s.start).replace(/[ \t]+$/, "");
	const after = s.text.slice(s.end);
	const lead =
		before === "" || before.endsWith("\n\n")
			? ""
			: before.endsWith("\n")
				? "\n"
				: "\n\n";
	const tail =
		after === "" || after.startsWith("\n\n")
			? ""
			: after.startsWith("\n")
				? "\n"
				: "\n\n";
	const at = before.length + lead.length;
	const caret = at + block.length;
	return {
		text: `${before}${lead}${block}${tail}${after}`,
		start: select ? at + select[0] : caret,
		end: select ? at + select[1] : caret,
	};
}

export const TABLE_TEMPLATE =
	"| Column | Column |\n| --- | --- |\n| Cell | Cell |";

/** A table at the caret, with its first heading selected. */
export function table(s: Sel): Sel {
	return insertBlock(atCaret(s), TABLE_TEMPLATE, [2, 8]);
}

/**
 * A container directive (`:::note` … `:::`) around the selection. With no selection, `placeholder`
 * is the content, and it is selected so that it can be typed over.
 */
export function containerBlock(s: Sel, open: string, placeholder: string): Sel {
	const inner = selectedText(s).trim();
	const content = inner === "" ? placeholder : inner;
	const block = `${open}\n${content}\n:::`;
	const select: [number, number] | undefined =
		inner === ""
			? [open.length + 1, open.length + 1 + content.length]
			: undefined;
	return insertBlock(s, block, select);
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)]|>)(\s+)(\[[ xX]\]\s+)?/;

/**
 * Enter in a list (or a quote): the next line starts the same way, numbered one up, a task
 * unticked. Enter on an empty item ends the list instead. Null outside a list, or with a
 * selection: then Enter is a plain new line.
 */
export function continueList(s: Sel): Sel | null {
	if (s.start !== s.end) return null;
	const from = lineStart(s.text, s.start);
	const line = s.text.slice(from, lineEnd(s.text, s.start));
	const m = LIST_ITEM.exec(line);
	if (!m || s.start < from + m[0].length) return null;
	const [whole, indent = "", mark = "", gap = "", task] = m;
	if (line.trim() === whole.trim()) {
		// An empty item: the list ends here.
		return splice(s, from, from + line.length, "", from);
	}
	const number = /^(\d+)([.)])$/.exec(mark);
	const next = number ? `${Number(number[1]) + 1}${number[2]}` : mark;
	const prefix = `\n${indent}${next}${gap}${task ? "[ ] " : ""}`;
	return splice(s, s.start, s.end, prefix, s.start + prefix.length);
}

/**
 * Tab in a list item: the item moves in by two spaces (Shift+Tab: out). Null outside a list, so
 * Tab still moves the focus there.
 */
export function indentList(s: Sel, out: boolean): Sel | null {
	const from = lineStart(s.text, s.start);
	const line = s.text.slice(from, lineEnd(s.text, s.start));
	if (!LIST_ITEM.exec(line) || line.trimStart().startsWith(">")) return null;
	if (!out) return splice(s, from, from, "  ", s.start + 2, s.end + 2);
	const remove = Math.min(2, line.length - line.trimStart().length);
	if (remove === 0) return s;
	return splice(
		s,
		from,
		from + remove,
		"",
		Math.max(from, s.start - remove),
		Math.max(from, s.end - remove),
	);
}
