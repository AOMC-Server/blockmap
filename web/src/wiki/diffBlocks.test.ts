import { describe, expect, test } from "bun:test";
import { diffRows } from "@blockmap/shared/diff";
import { collapseDiff, type DiffItem, hasChanges } from "./diffBlocks";

const numbered = (n: number) =>
	Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

/** The kind of each item, and for "same" and "gap" items their lines. */
const summary = (items: DiffItem[]) =>
	items.map((i) => (i.kind === "row" ? i.row.kind : [i.kind, i.lines]));

describe("collapseDiff", () => {
	test("an unchanged text is one block", () => {
		const rows = diffRows("a\nb", "a\nb");
		expect(collapseDiff(rows)).toEqual([{ kind: "same", lines: ["a", "b"] }]);
		expect(hasChanges(rows)).toBe(false);
	});

	test("a long unchanged run before a change folds, keeping the context next to it", () => {
		const items = collapseDiff(
			diffRows(`${numbered(10)}\nold`, `${numbered(10)}\nnew`),
		);
		expect(summary(items).slice(0, 2)).toEqual([
			["gap", numbered(8).split("\n")],
			["same", ["line 9", "line 10"]],
		]);
		expect(items[2]?.kind).toBe("row");
	});

	test("a long unchanged run after a change keeps the context before it", () => {
		const items = collapseDiff(
			diffRows(`old\n${numbered(10)}`, `new\n${numbered(10)}`),
		);
		expect(summary(items)).toEqual([
			"change",
			["same", ["line 1", "line 2"]],
			["gap", numbered(10).split("\n").slice(2)],
		]);
	});

	test("between two changes, both sides keep their context", () => {
		const items = collapseDiff(
			diffRows(`x\n${numbered(10)}\ny`, `X\n${numbered(10)}\nY`),
		);
		expect(
			summary(items).map((s) => (typeof s === "string" ? s : s[0])),
		).toEqual(["change", "same", "gap", "same", "change"]);
	});

	test("a short unchanged run is not folded", () => {
		const items = collapseDiff(diffRows("a\nb\nc\nold\nd", "a\nb\nc\nnew\nd"));
		expect(items.some((i) => i.kind === "gap")).toBe(false);
	});

	test("changes come through as rows, with word changes", () => {
		const items = collapseDiff(diffRows("x y", "x z"));
		expect(items).toHaveLength(1);
		expect(items[0]?.kind === "row" && items[0].row.kind).toBe("change");
	});
});
