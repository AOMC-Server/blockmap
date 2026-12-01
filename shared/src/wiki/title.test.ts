import { describe, expect, test } from "bun:test";
import { MAX_TITLE } from "./limits";
import {
	normalizeTitle,
	pageUrl,
	slugKey,
	slugOf,
	titleError,
	titleOfSlug,
} from "./title";

describe("titleError", () => {
	test("accepts ordinary titles", () => {
		expect(titleError("Iron farm")).toBeNull();
		expect(titleError("Café del Mar")).toBeNull();
		expect(titleError("a".repeat(MAX_TITLE))).toBeNull();
		expect(titleError("Specials")).toBeNull();
	});

	test("rejects empty and untrimmed", () => {
		expect(titleError("")).not.toBeNull();
		expect(titleError("   ")).not.toBeNull();
		expect(titleError(" A")).not.toBeNull();
		expect(titleError("A ")).not.toBeNull();
	});

	test("rejects too long", () => {
		expect(titleError("a".repeat(MAX_TITLE + 1))).not.toBeNull();
	});

	test("rejects forbidden characters", () => {
		for (const c of ["[", "]", "|", "#", "\n", "\t", "\u0000"]) {
			expect(titleError(`a${c}b`)).not.toBeNull();
		}
	});

	test("reserves Special:", () => {
		expect(titleError("Special:AllPages")).not.toBeNull();
		expect(titleError("special:x")).not.toBeNull();
		expect(titleError("SPECIAL:x")).not.toBeNull();
	});
});

describe("normalizeTitle", () => {
	test("trims, collapses and uppercases the first letter", () => {
		expect(normalizeTitle("  iron   farm ")).toBe("Iron farm");
		expect(normalizeTitle("iron_farm__two")).toBe("Iron farm two");
		expect(normalizeTitle("_ _a")).toBe("A");
		expect(normalizeTitle("")).toBe("");
		expect(normalizeTitle("éa")).toBe("Éa");
	});
});

describe("slugs", () => {
	test("slugOf", () => {
		expect(slugOf("iron farm")).toBe("Iron_farm");
		expect(slugOf("Iron  farm_x")).toBe("Iron_farm_x");
	});

	test("titleOfSlug", () => {
		expect(titleOfSlug("Iron_farm")).toBe("Iron farm");
	});

	test("slugKey is case-insensitive and NFC", () => {
		expect(slugKey("Iron_Farm")).toBe(slugKey("iron_farm"));
		expect(slugKey("e\u0301")).toBe(slugKey("\u00e9"));
	});

	test("pageUrl", () => {
		expect(pageUrl("Iron_farm")).toBe("/wiki/Iron_farm");
		expect(pageUrl("A:C")).toBe("/wiki/A:C");
		expect(titleError("A/B")).not.toBeNull();
		expect(pageUrl("Café_ü?")).toBe("/wiki/Caf%C3%A9_%C3%BC%3F");
		expect(pageUrl("A", "sec-1")).toBe("/wiki/A#sec-1");
		expect(pageUrl("A", null)).toBe("/wiki/A");
		expect(pageUrl("A", "")).toBe("/wiki/A");
	});
});
