import { describe, expect, test } from "bun:test";
import { featuresLinkingTo, linkedElsewhere } from "./pageOpen";

const page = (id: number) => ({ id, slug: `P${id}`, title: `P${id}` });

describe("featuresLinkingTo", () => {
	test("the features that link to the page, each once, across layers", () => {
		const shared = { id: 3, page: page(7) };
		const layers = [
			{
				features: [
					{ id: 1, page: page(7) },
					{ id: 2, page: page(8) },
					{ id: 4, page: null },
					shared,
				],
			},
			{ features: [shared, { id: 5, page: page(7) }] },
		];
		expect(featuresLinkingTo(layers, 7).map((f) => f.id)).toEqual([1, 3, 5]);
		expect(featuresLinkingTo(layers, 9)).toEqual([]);
	});

	test("a link to a deleted page is not a link to it", () => {
		const gone = { id: 6, page: { ...page(7), deleted: true } };
		expect(featuresLinkingTo([{ features: [gone] }], 7)).toEqual([]);
	});
});

describe("linkedElsewhere", () => {
	const dims = [{ slug: "overworld" }, { slug: "nether" }, { slug: "end" }];
	const f = (id: number, dimension: string) => ({ id, dimension });

	test("groups by dimension, leaves out the current one, keeps the dimensions' order", () => {
		const features = [
			f(1, "end"),
			f(2, "overworld"),
			f(3, "nether"),
			f(4, "end"),
		];
		const groups = linkedElsewhere(features, "overworld", dims);
		expect(groups.map((g) => g.slug)).toEqual(["nether", "end"]);
		expect(groups[1]?.features.map((x) => x.id)).toEqual([1, 4]);
	});

	test("a dimension that is not shown is left out", () => {
		const groups = linkedElsewhere([f(1, "archived")], "overworld", dims);
		expect(groups).toEqual([]);
	});

	test("with no dimension being viewed, every shown one counts", () => {
		expect(linkedElsewhere([f(1, "nether")], null, dims)).toEqual([
			{ slug: "nether", features: [f(1, "nether")] },
		]);
	});
});
