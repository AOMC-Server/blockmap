import { describe, expect, test } from "bun:test";
import {
	type DiffOp,
	type DiffRow,
	diffLines,
	diffRows,
	diffWords,
} from "./diff";

/** Text of the "same" and "remove" ops (the old side), or "same" and "add" (the new side). */
const side = (ops: DiffOp[], drop: "add" | "remove") =>
	ops
		.filter((o) => o.kind !== drop)
		.map((o) => o.text)
		.join("");

const lineSide = (ops: DiffOp[], drop: "add" | "remove") =>
	ops
		.filter((o) => o.kind !== drop)
		.flatMap((o) => o.text.split("\n"))
		.join("\n");

const rowLines = (rows: DiffRow[], drop: "add" | "remove") =>
	rows
		.flatMap((r) => {
			if (r.kind === "change") return [side(r.ops, drop)];
			return r.kind === drop ? [] : [r.text];
		})
		.join("\n");

/** Deterministic PRNG (mulberry32) so the randomized cases are repeatable. */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Lines in a random text, drawn from a small pool so that inputs share lines. */
const POOL = [
	"",
	"a",
	"b",
	"foo bar",
	"  indented",
	"héllo wörld",
	"😀 smile",
	"x",
	"y z",
];

function randomText(rand: () => number) {
	const count = Math.floor(rand() * 8);
	const lines: string[] = [];
	for (let i = 0; i < count; i++)
		lines.push(POOL[Math.floor(rand() * POOL.length)] as string);
	return lines.join("\n");
}

/** Number of lines that are added plus removed in the smallest possible line edit (via LCS). */
function minimalLineEdits(a: string, b: string) {
	const x = a === "" ? [] : a.split("\n");
	const y = b === "" ? [] : b.split("\n");
	const dp = Array.from({ length: x.length + 1 }, () =>
		new Array<number>(y.length + 1).fill(0),
	);
	for (let i = x.length - 1; i >= 0; i--)
		for (let j = y.length - 1; j >= 0; j--)
			dp[i]![j] =
				x[i] === y[j]
					? dp[i + 1]![j + 1]! + 1
					: Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
	const lcs = dp[0]![0]!;
	return x.length + y.length - 2 * lcs;
}

describe("diffLines", () => {
	test("empty inputs", () => {
		expect(diffLines("", "")).toEqual([]);
		expect(diffLines("", "a")).toEqual([{ kind: "add", text: "a" }]);
		expect(diffLines("a", "")).toEqual([{ kind: "remove", text: "a" }]);
	});

	test("identical inputs are one same op", () => {
		expect(diffLines("one\ntwo\nthree", "one\ntwo\nthree")).toEqual([
			{ kind: "same", text: "one\ntwo\nthree" },
		]);
	});

	test("inserted and removed lines", () => {
		expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "b" },
			{ kind: "add", text: "x" },
			{ kind: "same", text: "c" },
		]);
	});

	test("consecutive lines of one kind are merged", () => {
		expect(diffLines("a\nb\nc", "a\nd\ne\nf\nc")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "b" },
			{ kind: "add", text: "d\ne\nf" },
			{ kind: "same", text: "c" },
		]);
	});

	test("completely different inputs", () => {
		expect(diffLines("a\nb", "c\nd")).toEqual([
			{ kind: "remove", text: "a\nb" },
			{ kind: "add", text: "c\nd" },
		]);
	});

	test("trailing newline and blank lines are lines", () => {
		expect(diffLines("a\n", "a")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "" },
		]);
		expect(diffLines("\n", "")).toEqual([{ kind: "remove", text: "\n" }]);
	});

	test("unicode lines", () => {
		expect(diffLines("café\n日本\n😀", "café\n日本語\n😀")).toEqual([
			{ kind: "same", text: "café" },
			{ kind: "remove", text: "日本" },
			{ kind: "add", text: "日本語" },
			{ kind: "same", text: "😀" },
		]);
	});

	test("reconstructs both sides", () => {
		const a = "x\ny\n\nz";
		const b = "y\nw\n\nz\nq";
		const ops = diffLines(a, b);
		expect(lineSide(ops, "add")).toBe(a);
		expect(lineSide(ops, "remove")).toBe(b);
	});

	test("large inputs over the cell limit fall back to remove and add", () => {
		const a = Array.from({ length: 2001 }, (_, i) => `a${i}`).join("\n");
		const b = Array.from({ length: 2001 }, (_, i) => `b${i}`).join("\n");
		expect(diffLines(a, b)).toEqual([
			{ kind: "remove", text: a },
			{ kind: "add", text: b },
		]);
	});

	test("large inputs keep common prefix and suffix over the limit", () => {
		const head = "same";
		const tail = "end";
		const a = [
			head,
			...Array.from({ length: 2001 }, (_, i) => `a${i}`),
			tail,
		].join("\n");
		const b = [
			head,
			...Array.from({ length: 2001 }, (_, i) => `b${i}`),
			tail,
		].join("\n");
		expect(diffLines(a, b)).toEqual([
			{ kind: "same", text: head },
			{ kind: "remove", text: a.split("\n").slice(1, -1).join("\n") },
			{ kind: "add", text: b.split("\n").slice(1, -1).join("\n") },
			{ kind: "same", text: tail },
		]);
	});
});

describe("diffWords", () => {
	test("empty inputs", () => {
		expect(diffWords("", "")).toEqual([]);
		expect(diffWords("", "hi")).toEqual([{ kind: "add", text: "hi" }]);
	});

	test("identical inputs", () => {
		expect(diffWords("same text", "same text")).toEqual([
			{ kind: "same", text: "same text" },
		]);
	});

	test("changed word keeps surrounding whitespace", () => {
		expect(diffWords("the quick fox", "the slow fox")).toEqual([
			{ kind: "same", text: "the " },
			{ kind: "remove", text: "quick" },
			{ kind: "add", text: "slow" },
			{ kind: "same", text: " fox" },
		]);
	});

	test("punctuation is its own token", () => {
		expect(diffWords("a,b", "a;b")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "," },
			{ kind: "add", text: ";" },
			{ kind: "same", text: "b" },
		]);
	});

	test("word characters include digits, underscores and accents", () => {
		expect(diffWords("naïve_1 x", "naïve_2 x")).toEqual([
			{ kind: "remove", text: "naïve_1" },
			{ kind: "add", text: "naïve_2" },
			{ kind: "same", text: " x" },
		]);
	});

	test("a surrogate pair is one token", () => {
		expect(diffWords("a😀b", "a😃b")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "😀" },
			{ kind: "add", text: "😃" },
			{ kind: "same", text: "b" },
		]);
	});

	test("newlines count as whitespace", () => {
		expect(diffWords("a\nb", "a b")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "\n" },
			{ kind: "add", text: " " },
			{ kind: "same", text: "b" },
		]);
	});

	test("completely different inputs", () => {
		expect(diffWords("abc", "xyz")).toEqual([
			{ kind: "remove", text: "abc" },
			{ kind: "add", text: "xyz" },
		]);
	});

	test("reconstructs both sides exactly", () => {
		const a = "Ünïcode café 日本語 😀 and  spaces,\nnew line.";
		const b = "Unicode café 日本 😃 and spaces;\n\nnew line!";
		const ops = diffWords(a, b);
		expect(side(ops, "add")).toBe(a);
		expect(side(ops, "remove")).toBe(b);
	});
});

describe("diffRows", () => {
	test("empty inputs", () => {
		expect(diffRows("", "")).toEqual([]);
	});

	test("pairs a removed and added block into a change row", () => {
		const rows = diffRows(
			"keep\nthe quick fox\nend",
			"keep\nthe slow fox\nend",
		);
		expect(rows).toEqual([
			{ kind: "same", text: "keep" },
			{
				kind: "change",
				ops: [
					{ kind: "same", text: "the " },
					{ kind: "remove", text: "quick" },
					{ kind: "add", text: "slow" },
					{ kind: "same", text: " fox" },
				],
			},
			{ kind: "same", text: "end" },
		]);
	});

	test("pure additions and removals stay as add and remove rows", () => {
		expect(diffRows("a\nb", "a\nx\ny\nb")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "add", text: "x\ny" },
			{ kind: "same", text: "b" },
		]);
		expect(diffRows("a\nb\nc", "a\nc")).toEqual([
			{ kind: "same", text: "a" },
			{ kind: "remove", text: "b" },
			{ kind: "same", text: "c" },
		]);
	});

	test("unequal blocks are paired as one change", () => {
		const rows = diffRows("x\ny", "p\nq\nr");
		expect(rows.length).toBe(1);
		expect(rows[0]?.kind).toBe("change");
		const row = rows[0] as Extract<DiffRow, { kind: "change" }>;
		expect(side(row.ops, "add")).toBe("x\ny");
		expect(side(row.ops, "remove")).toBe("p\nq\nr");
	});

	test("reconstructs both sides", () => {
		const a = "alpha beta\ngamma\n\ndelta epsilon\nzeta";
		const b = "alpha gamma\ngamma two\n\ndelta epsilon!\neta\nzeta";
		const rows = diffRows(a, b);
		expect(rowLines(rows, "add")).toBe(a);
		expect(rowLines(rows, "remove")).toBe(b);
	});
});

describe("randomized reconstruction", () => {
	const rand = rng(20261201);
	const cases = Array.from(
		{ length: 200 },
		() => [randomText(rand), randomText(rand)] as const,
	);

	test.each(cases)("diffLines reconstructs %j", (a, b) => {
		const ops = diffLines(a, b);
		expect(lineSide(ops, "add")).toBe(a);
		expect(lineSide(ops, "remove")).toBe(b);
	});

	test.each(cases)("diffLines is a minimal line edit for %j", (a, b) => {
		const ops = diffLines(a, b);
		const edits = ops
			.filter((o) => o.kind !== "same")
			.reduce((n, o) => n + o.text.split("\n").length, 0);
		expect(edits).toBe(minimalLineEdits(a, b));
	});

	test.each(cases)("diffWords reconstructs %j", (a, b) => {
		const ops = diffWords(a, b);
		expect(side(ops, "add")).toBe(a);
		expect(side(ops, "remove")).toBe(b);
	});

	test.each(cases)("diffRows reconstructs %j", (a, b) => {
		const rows = diffRows(a, b);
		expect(rowLines(rows, "add")).toBe(a);
		expect(rowLines(rows, "remove")).toBe(b);
	});
});
