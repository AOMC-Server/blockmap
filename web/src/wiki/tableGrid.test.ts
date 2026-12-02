import { describe, expect, test } from "bun:test";
import { parseTableBody, writeTableBody } from "@blockmap/shared/wiki";
import {
	addColumn,
	addRow,
	merge,
	removeColumn,
	removeRow,
	setBody,
	split,
	toGrid,
	toModel,
} from "./tableGrid";

const SRC = "! colspan=2 | T\n|-\n| rowspan=2 | A\n| B\n|-\n| C";
const shape = (g: ReturnType<typeof toGrid>) =>
	toModel(g).rows.map((r) =>
		r.map((c) => `${c.body}:${c.colspan}x${c.rowspan}`),
	);

describe("grid", () => {
	test("spans make a rectangle and come back as they were", () => {
		const grid = toGrid(parseTableBody(SRC));
		expect(grid.map((r) => r.length)).toEqual([2, 2, 2]);
		expect(toModel(grid).rows).toEqual(parseTableBody(SRC).rows);
	});

	test("merge joins the cells' text; split gives single cells back", () => {
		let g = toGrid(parseTableBody("| a\n| b\n|-\n| c\n| d"));
		g = merge(g, { r1: 0, c1: 0, r2: 1, c2: 0 });
		expect(shape(g)).toEqual([["a\n\nc:1x2", "b:1x1"], ["d:1x1"]]);
		g = split(g, 0, 0);
		expect(shape(g)).toEqual([
			["a\n\nc:1x1", "b:1x1"],
			[":1x1", "d:1x1"],
		]);
	});

	test("merging grows to take in a cell it would cut", () => {
		const g = merge(toGrid(parseTableBody(SRC)), {
			r1: 0,
			c1: 1,
			r2: 1,
			c2: 1,
		});
		expect(toModel(g).rows[0]?.[0]).toMatchObject({ colspan: 2, rowspan: 3 });
	});

	test("a row or column inserted through a merged cell grows it", () => {
		const g = toGrid(parseTableBody(SRC));
		expect(shape(addRow(g, 2))[1]).toEqual(["A:1x3", "B:1x1"]);
		expect(shape(addRow(g, 1))[0]).toEqual(["T:2x1"]);
		expect(shape(addColumn(g, 1))[0]).toEqual(["T:3x1"]);
	});

	test("removing keeps the table whole and never empties it", () => {
		const g = toGrid(parseTableBody(SRC));
		expect(shape(removeRow(g, 1))[1]).toEqual(
			["A:1x1", "C:1x1"].slice(0, 1).concat(["C:1x1"]),
		);
		expect(shape(removeColumn(g, 1))[0]).toEqual(["T:1x1"]);
		const one = toGrid(parseTableBody("| x"));
		expect(removeRow(one, 0)).toBe(one);
		expect(removeColumn(one, 0)).toBe(one);
	});

	test("a row of only spanned cells survives writing and reading", () => {
		const g = merge(toGrid(parseTableBody("| a\n| b\n|-\n| c\n| d")), {
			r1: 0,
			c1: 0,
			r2: 1,
			c2: 1,
		});
		const again = toGrid(parseTableBody(writeTableBody(toModel(g))));
		expect(again.length).toBe(2);
	});

	test("changes do not touch the grid they came from", () => {
		const g = toGrid(parseTableBody("| a"));
		setBody(g, 0, 0, "z");
		expect(g[0]?.[0]?.body).toBe("a");
	});
});
