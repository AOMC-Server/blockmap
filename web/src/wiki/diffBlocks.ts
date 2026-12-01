/**
 * What a diff shows: its rows, with the unchanged lines between changes folded into a gap that
 * can be opened, and only a few lines of context kept beside each change. Pure.
 */
import type { DiffRow } from "@blockmap/shared/diff";

/** Unchanged lines kept next to a change. */
export const CONTEXT_LINES = 2;
/** A run of unchanged lines is folded only when it hides at least this many. */
const MIN_GAP = 3;

export type DiffItem =
	| { kind: "same"; lines: string[] }
	| { kind: "gap"; lines: string[] }
	| { kind: "row"; row: Exclude<DiffRow, { kind: "same" }> };

export function collapseDiff(rows: readonly DiffRow[]): DiffItem[] {
	const out: DiffItem[] = [];
	rows.forEach((row, i) => {
		if (row.kind !== "same") {
			out.push({ kind: "row", row });
			return;
		}
		const lines = row.text.split("\n");
		const hasBefore = i > 0;
		const hasAfter = i < rows.length - 1;
		if (!hasBefore && !hasAfter) {
			out.push({ kind: "same", lines });
			return;
		}
		const head = hasBefore ? CONTEXT_LINES : 0;
		const tail = hasAfter ? CONTEXT_LINES : 0;
		const hidden = lines.length - head - tail;
		if (hidden < MIN_GAP) {
			out.push({ kind: "same", lines });
			return;
		}
		if (head > 0) out.push({ kind: "same", lines: lines.slice(0, head) });
		out.push({ kind: "gap", lines: lines.slice(head, head + hidden) });
		if (tail > 0) out.push({ kind: "same", lines: lines.slice(-tail) });
	});
	return out;
}

/** Whether the rows show any change at all. */
export const hasChanges = (rows: readonly DiffRow[]) =>
	rows.some((r) => r.kind !== "same");
