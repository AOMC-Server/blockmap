import { describe, expect, test } from "bun:test";
import { distToPolyline } from "./geometry";
import {
	halfwayAlong,
	markerPoint,
	PAGE_BADGE,
	PAGE_BADGE_H,
	PAGE_BADGE_W,
} from "./pageMarkers";

/** The cells of the badge, by tone, from its rectangles. */
function cellsOf(tone: keyof typeof PAGE_BADGE) {
	const cells = new Set<string>();
	for (const r of PAGE_BADGE[tone])
		for (let y = r.y; y < r.y + r.h; y++)
			for (let x = r.x; x < r.x + r.w; x++) cells.add(`${x},${y}`);
	return cells;
}

describe("PAGE_BADGE", () => {
	test("its rectangles cover every cell of the badge once, and no more", () => {
		const all = [...cellsOf("edge"), ...cellsOf("paper"), ...cellsOf("ink")];
		expect(all.length).toBe(PAGE_BADGE_W * PAGE_BADGE_H);
		expect(new Set(all).size).toBe(all.length);
		for (const cell of all) {
			const [x, y] = cell.split(",").map(Number) as [number, number];
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x).toBeLessThan(PAGE_BADGE_W);
			expect(y).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThan(PAGE_BADGE_H);
		}
	});

	test("a dark edge all round, white paper, and three lines of text", () => {
		const edge = cellsOf("edge");
		for (let x = 0; x < PAGE_BADGE_W; x++) {
			expect(edge.has(`${x},0`)).toBe(true);
			expect(edge.has(`${x},${PAGE_BADGE_H - 1}`)).toBe(true);
		}
		for (let y = 0; y < PAGE_BADGE_H; y++) {
			expect(edge.has(`0,${y}`)).toBe(true);
			expect(edge.has(`${PAGE_BADGE_W - 1},${y}`)).toBe(true);
		}
		const ink = cellsOf("ink");
		const lines = new Set([...ink].map((c) => c.split(",")[1]));
		expect(lines.size).toBe(3);
		expect(cellsOf("paper").size).toBeGreaterThan(ink.size);
	});
});

describe("halfwayAlong", () => {
	test("the middle of a straight line", () => {
		expect(
			halfwayAlong([
				[0, 0],
				[10, 0],
			]),
		).toEqual([5, 0]);
	});

	test("halfway by length, not by vertex", () => {
		// 10 blocks along x, then 30 along z: the half is 20 blocks in, 10 blocks up the second leg.
		expect(
			halfwayAlong([
				[0, 0],
				[10, 0],
				[10, 30],
			]),
		).toEqual([10, 10]);
	});

	test("no points, and a single point", () => {
		expect(halfwayAlong([])).toBeNull();
		expect(halfwayAlong([[4, 7]])).toEqual([4, 7]);
	});

	test("zero length stays on the point", () => {
		expect(
			halfwayAlong([
				[3, 3],
				[3, 3],
			]),
		).toEqual([3, 3]);
	});
});

describe("markerPoint", () => {
	test("a line's marker is on its longest path", () => {
		const short = [
			[100, 100],
			[101, 100],
		] as const;
		const long = [
			[0, 0],
			[20, 0],
		] as const;
		expect(markerPoint("line", [short, long])).toEqual([10, 0]);
	});

	test("an area's marker is at its middle when that is inside it", () => {
		const square = [
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
		] as const;
		expect(markerPoint("polygon", [square])).toEqual([5, 5]);
	});

	test("an area whose middle is outside it gets a marker on its outline", () => {
		// A U shape: the middle of its bounds is in the gap.
		const u = [
			[0, 0],
			[3, 0],
			[3, 8],
			[7, 8],
			[7, 0],
			[10, 0],
			[10, 10],
			[0, 10],
		] as const;
		const at = markerPoint("polygon", [u]);
		expect(at).not.toBeNull();
		const [x, z] = at as [number, number];
		expect(distToPolyline(x, z, u, true)).toBeLessThan(1e-9);
	});

	test("nothing to mark", () => {
		expect(markerPoint("line", [])).toBeNull();
		expect(markerPoint("polygon", [[]])).toBeNull();
	});
});
