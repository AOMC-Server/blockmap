import { describe, expect, test } from "bun:test";
import { centreOf, groupBySection, onMapSummary } from "./onMap";

describe("groupBySection", () => {
	test("the whole page comes first, then the sections in the page's order", () => {
		const items = [
			{ id: 1, section: "Smelting" },
			{ id: 2, section: null },
			{ id: 3, section: "Mining" },
			{ id: 4, section: "Smelting" },
		];
		const groups = groupBySection(items, ["Mining", "Smelting"]);
		expect(groups.map((g) => g.section)).toEqual([null, "Mining", "Smelting"]);
		expect(groups[2]?.items.map((i) => i.id)).toEqual([1, 4]);
	});

	test("sections the page does not list follow the others, in order of appearance", () => {
		const items = [
			{ section: "Gone" },
			{ section: "Mining" },
			{ section: "Also gone" },
			{ section: null },
		];
		const groups = groupBySection(items, ["Mining"]);
		expect(groups.map((g) => g.section)).toEqual([
			null,
			"Mining",
			"Gone",
			"Also gone",
		]);
	});

	test("without an order, the first appearance decides, the whole page still first", () => {
		const items = [{ section: "B" }, { section: "A" }, { section: null }];
		expect(groupBySection(items).map((g) => g.section)).toEqual([
			null,
			"B",
			"A",
		]);
	});

	test("nothing in, nothing out", () => {
		expect(groupBySection([])).toEqual([]);
	});
});

describe("centreOf", () => {
	test("the middle of the bounding box, rounded to blocks", () => {
		expect(
			centreOf([
				[0, 0],
				[10, 4],
				[3, -7],
			]),
		).toEqual([5, -1]);
		expect(
			centreOf([
				[1, 1],
				[2, 2],
			]),
		).toEqual([2, 2]);
	});

	test("a pin is its own centre", () => {
		expect(centreOf([[-120, 64]])).toEqual([-120, 64]);
	});

	test("no points, no centre", () => {
		expect(centreOf([])).toBeNull();
	});
});

describe("onMapSummary", () => {
	test("counts each kind, with the plural where it is needed", () => {
		expect(onMapSummary({ features: 3, layers: 1, players: 0 })).toBe(
			"3 features, 1 layer",
		);
		expect(onMapSummary({ features: 1, layers: 0, players: 2 })).toBe(
			"1 feature, 2 players",
		);
	});

	test("nothing on the map is no summary", () => {
		expect(onMapSummary({ features: 0, layers: 0, players: 0 })).toBeNull();
	});
});
