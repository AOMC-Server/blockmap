export type DiffOp = { kind: "same" | "add" | "remove"; text: string };

export type DiffRow =
	| { kind: "same"; text: string }
	| { kind: "add"; text: string }
	| { kind: "remove"; text: string }
	| { kind: "change"; ops: DiffOp[] };

type Edit = DiffOp;

/** Most token pairs the middle of a diff may have before it is shown as a full replacement. */
const MAX_CELLS = 4_000_000;

/** Runs of word characters, runs of whitespace, or any single other code point. */
const WORD = /[\p{L}\p{N}\p{M}_]+|\s+|[\s\S]/gu;

const splitLines = (s: string) => (s === "" ? [] : s.split("\n"));
const words = (s: string) => s.match(WORD) ?? [];

/** Myers' O(ND) shortest edit script, as one edit per token in order. */
function myers(a: string[], b: string[]): Edit[] {
	const n = a.length;
	const m = b.length;
	const max = n + m;
	const off = max + 1;
	const v = new Int32Array(2 * max + 3);
	const trace: Int32Array[] = [];
	for (let d = 0; ; d++) {
		trace.push(v.slice(off - d - 1, off + d + 2));
		for (let k = -d; k <= d; k += 2) {
			const down =
				k === -d || (k !== d && (v[off + k - 1] ?? 0) < (v[off + k + 1] ?? 0));
			let x = down ? (v[off + k + 1] ?? 0) : (v[off + k - 1] ?? 0) + 1;
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[off + k] = x;
			if (x >= n && y >= m) return backtrack(trace, a, b, n, m);
		}
	}
}

function backtrack(
	trace: Int32Array[],
	a: string[],
	b: string[],
	n: number,
	m: number,
): Edit[] {
	const out: Edit[] = [];
	let x = n;
	let y = m;
	for (let d = trace.length - 1; d >= 0; d--) {
		const snap = trace[d] ?? new Int32Array();
		const at = (k: number) => snap[k + d + 1] ?? 0;
		const k = x - y;
		const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
		const pk = down ? k + 1 : k - 1;
		const px = at(pk);
		const py = px - pk;
		while (x > px && y > py) {
			out.push({ kind: "same", text: a[x - 1] ?? "" });
			x--;
			y--;
		}
		if (d > 0) {
			if (down) out.push({ kind: "add", text: b[py] ?? "" });
			else out.push({ kind: "remove", text: a[px] ?? "" });
		}
		x = px;
		y = py;
	}
	return out.reverse();
}

/** Edits for two token lists: shared prefix and suffix are kept, then Myers runs on the middle. */
function diffTokens(a: string[], b: string[]): Edit[] {
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const midA = a.slice(start, endA);
	const midB = b.slice(start, endB);
	const mid: Edit[] =
		midA.length * midB.length > MAX_CELLS
			? [
					...midA.map((text): Edit => ({ kind: "remove", text })),
					...midB.map((text): Edit => ({ kind: "add", text })),
				]
			: myers(midA, midB);
	const same = (texts: string[]) =>
		texts.map((text): Edit => ({ kind: "same", text }));
	return [...same(a.slice(0, start)), ...mid, ...same(a.slice(endA))];
}

/** Joins adjacent edits of the same kind; `sep` goes between their texts. */
function merge(edits: Edit[], sep: string): DiffOp[] {
	const out: DiffOp[] = [];
	for (const e of edits) {
		const last = out.at(-1);
		if (last && last.kind === e.kind) last.text += sep + e.text;
		else out.push({ kind: e.kind, text: e.text });
	}
	return out;
}

/**
 * Line diff. Lines are split on "\n" (the empty string has no lines). Each op's text is one or
 * more whole lines joined with "\n". Concatenating the lines of the "same" and "remove" ops, in
 * order, and joining them with "\n" gives `a`; the same for "same" and "add" gives `b`.
 */
export function diffLines(a: string, b: string): DiffOp[] {
	return merge(diffTokens(splitLines(a), splitLines(b)), "\n");
}

/**
 * Word diff. Tokens are runs of word characters, runs of whitespace, and single other code
 * points, so concatenating the "same" and "remove" texts gives `a`, and "same" and "add" give `b`.
 */
export function diffWords(a: string, b: string): DiffOp[] {
	return merge(diffTokens(words(a), words(b)), "");
}

/**
 * Line diff where each run of removed and added lines is word-diffed as one block, so a changed
 * line shows which words changed. Reconstructs `a` and `b` as `diffLines` does.
 */
export function diffRows(a: string, b: string): DiffRow[] {
	const rows: DiffRow[] = [];
	let removed: string[] = [];
	let added: string[] = [];
	const flush = () => {
		if (removed.length && added.length)
			rows.push({
				kind: "change",
				ops: diffWords(removed.join("\n"), added.join("\n")),
			});
		else if (removed.length)
			rows.push({ kind: "remove", text: removed.join("\n") });
		else if (added.length) rows.push({ kind: "add", text: added.join("\n") });
		removed = [];
		added = [];
	};
	for (const op of diffLines(a, b)) {
		if (op.kind === "same") {
			flush();
			rows.push({ kind: "same", text: op.text });
		} else if (op.kind === "remove") removed.push(op.text);
		else added.push(op.text);
	}
	flush();
	return rows;
}
