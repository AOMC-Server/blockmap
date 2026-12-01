import { describe, expect, test } from "bun:test";
import { MAX_FILTER_LENGTH } from "@blockmap/shared/featureFilter";
import { formatUrl, parseUrl } from "./url";

describe("url state", () => {
	test("parses everything", () => {
		expect(parseUrl("?dim=nether&x=-12&z=340&zoom=1.5&rev=7&embed=1")).toEqual({
			dim: "nether",
			view: { centerX: -12, centerZ: 340, zoom: 1.5 },
			rev: 7,
			embed: true,
			layers: null,
			feature: null,
			filter: null,
			page: null,
		});
	});

	test("empty URL means defaults", () => {
		expect(parseUrl("")).toEqual({
			dim: null,
			view: { centerX: undefined, centerZ: undefined, zoom: undefined },
			rev: null,
			embed: false,
			layers: null,
			feature: null,
			filter: null,
			page: null,
		});
	});

	test("parses the wiki page beside the map, and its section", () => {
		expect(
			parseUrl("?dim=overworld&page=Iron_farm&section=smelting").page,
		).toEqual({ slug: "Iron_farm", section: "smelting" });
		expect(parseUrl("?page=Iron+farm").page).toEqual({
			slug: "Iron farm",
			section: null,
		});
		expect(parseUrl("?page=Iron%20farm&section=%20%20").page).toEqual({
			slug: "Iron farm",
			section: null,
		});
	});

	test("a section without a page is ignored, and so is a page that cannot exist", () => {
		expect(parseUrl("?section=smelting").page).toBeNull();
		expect(parseUrl("?page=").page).toBeNull();
		expect(parseUrl("?page=%20%20").page).toBeNull();
		expect(parseUrl("?page=Special:AllPages").page).toBeNull();
		expect(parseUrl(`?page=${"a".repeat(201)}`).page).toBeNull();
	});

	test("the page is written back to the address bar, and round trips", () => {
		const state = {
			dim: "overworld",
			view: { centerX: 10, centerZ: -4, zoom: 2 },
			rev: null,
			embed: false,
		};
		const plain = formatUrl(state);
		expect(plain).not.toContain("page");
		expect(formatUrl({ ...state, page: null })).toBe(plain);
		const url = formatUrl({
			...state,
			page: { slug: "Iron farm", section: "Smelting & co" },
		});
		expect(parseUrl(url).page).toEqual({
			slug: "Iron farm",
			section: "Smelting & co",
		});
		expect(
			parseUrl(
				formatUrl({ ...state, page: { slug: "Iron_farm", section: null } }),
			).page,
		).toEqual({ slug: "Iron_farm", section: null });
	});

	test("parses the layers of a shared view", () => {
		expect(parseUrl("?layers=3,1,x,-2,1.5,7").layers).toEqual([3, 1, 7]);
		// Listed but empty: no layer is shown, which differs from not listed.
		expect(parseUrl("?layers=").layers).toEqual([]);
	});

	test("parses the feature to go to", () => {
		expect(parseUrl("?dim=overworld&feature=42").feature).toBe(42);
		expect(parseUrl("?feature=x").feature).toBeNull();
		expect(parseUrl("?feature=-3").feature).toBeNull();
	});

	test("parses the feature filter of a shared link", () => {
		expect(parseUrl("?filter=type%3Aarea+owner%3ANotch").filter).toBe(
			"type:area owner:Notch",
		);
		expect(parseUrl("?filter=%20%20type:pin%20").filter).toBe("type:pin");
		expect(parseUrl("?filter=").filter).toBeNull();
		expect(parseUrl("?filter=%20%20").filter).toBeNull();
		expect(parseUrl("?dim=nether").filter).toBeNull();
	});

	test("a filter that is too long is ignored", () => {
		const long = "a".repeat(MAX_FILTER_LENGTH + 1);
		expect(parseUrl(`?filter=${long}`).filter).toBeNull();
		const fits = "a".repeat(MAX_FILTER_LENGTH);
		expect(parseUrl(`?filter=${fits}`).filter).toBe(fits);
	});

	test("the filter is never put in the address bar", () => {
		const state = {
			dim: "nether",
			view: { centerX: 0, centerZ: 0, zoom: 1 },
			rev: null,
			embed: false,
			filter: "type:pin",
		};
		expect(formatUrl(state)).not.toContain("filter");
	});

	test("ignores the old map parameter", () => {
		expect(parseUrl("?map=blockmap&dim=nether")).not.toHaveProperty("map");
		expect(
			formatUrl({
				dim: "nether",
				view: { centerX: 0, centerZ: 0, zoom: 1 },
				rev: null,
				embed: false,
			}),
		).not.toContain("map");
	});

	test("ignores garbage numbers and negative or fractional revs", () => {
		const s = parseUrl("?x=abc&z=&zoom=Infinity&rev=-1");
		expect(s.view).toEqual({
			centerX: undefined,
			centerZ: undefined,
			zoom: undefined,
		});
		expect(s.rev).toBeNull();
		expect(parseUrl("?rev=1.5").rev).toBeNull();
	});

	test("format omits rev at head and embed when off, and round trips", () => {
		const state = {
			dim: "overworld",
			view: { centerX: 10.4, centerZ: -3.6, zoom: 2.456 },
			rev: null,
			embed: false,
		};
		const url = formatUrl(state);
		expect(url).toBe("?dim=overworld&x=10&z=-4&zoom=2.46");
		expect(parseUrl(url).view).toEqual({
			centerX: 10,
			centerZ: -4,
			zoom: 2.46,
		});
		expect(formatUrl({ ...state, rev: 3, embed: true })).toContain(
			"rev=3&embed=1",
		);
	});
});
