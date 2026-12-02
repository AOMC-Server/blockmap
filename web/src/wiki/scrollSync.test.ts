import { describe, expect, test } from "bun:test";
import { syncedScroll } from "./scrollSync";

describe("syncedScroll", () => {
	test("in step between anchors, with a tall table not pushing the rest out", () => {
		// Text: a heading at 100 and another at 300. Preview: a tall table between them.
		const anchors = [
			{ source: 100, preview: 100 },
			{ source: 300, preview: 1300 },
		];
		expect(syncedScroll(0, anchors, 1000, 2000)).toBe(0);
		expect(syncedScroll(100, anchors, 1000, 2000)).toBe(100);
		expect(syncedScroll(200, anchors, 1000, 2000)).toBe(700);
		expect(syncedScroll(300, anchors, 1000, 2000)).toBe(1300);
		expect(syncedScroll(1000, anchors, 1000, 2000)).toBe(2000);
	});

	test("anchors out of order or past the end are left out", () => {
		const anchors = [
			{ source: 100, preview: 500 },
			{ source: 200, preview: 400 },
			{ source: 5000, preview: 5000 },
		];
		expect(syncedScroll(150, anchors, 1000, 1000)).toBeCloseTo(
			500 + (50 / 900) * 500,
		);
	});

	test("without anchors, in proportion", () => {
		expect(syncedScroll(250, [], 1000, 2000)).toBe(500);
		expect(syncedScroll(10, [], 0, 0)).toBe(0);
	});
});
