import { describe, expect, test } from "bun:test";
import { distToPolyline } from "./geometry";
import { halfwayAlong, markerPoint } from "./pageMarkers";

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
