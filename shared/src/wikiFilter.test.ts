import { describe, expect, test } from "bun:test";
import { MAX_FILTER_LENGTH } from "./schemas";
import { parsePageFilter } from "./wikiFilter";

function terms(text: string) {
	const parsed = parsePageFilter(text);
	if (!parsed.ok) throw new Error(`${text}: ${parsed.error}`);
	return parsed.terms;
}

function errorOf(text: string) {
	const parsed = parsePageFilter(text);
	if (parsed.ok) throw new Error(`${text} should not parse`);
	return parsed;
}

describe("parsePageFilter", () => {
	test("empty and blank texts have no terms", () => {
		expect(terms("")).toEqual([]);
		expect(terms("   ")).toEqual([]);
	});

	test("a property term", () => {
		expect(terms("tags:redstone")).toEqual([
			{ neg: false, field: "tags", values: ["redstone"], start: 0, end: 13 },
		]);
	});

	test("tag is short for tags", () => {
		expect(terms("tag:Farm")[0]).toMatchObject({
			field: "tags",
			values: ["Farm"],
		});
	});

	test("field names are lowercase; values keep their case", () => {
		expect(terms("Type:Base")[0]).toMatchObject({
			field: "type",
			values: ["Base"],
		});
	});

	test("a comma gives any of several values", () => {
		expect(terms("type:base,town")[0]).toMatchObject({
			field: "type",
			values: ["base", "town"],
		});
	});

	test("quotes keep spaces and commas in a value", () => {
		expect(terms('type:"big base,north"')[0]).toMatchObject({
			field: "type",
			values: ["big base,north"],
		});
		expect(terms('type:"a b",c')[0]).toMatchObject({
			values: ["a b", "c"],
		});
	});

	test("a minus sign leaves matching pages out", () => {
		expect(terms("-tags:draft")).toEqual([
			{ neg: true, field: "tags", values: ["draft"], start: 0, end: 11 },
		]);
		expect(terms("-word")[0]).toMatchObject({ neg: true, field: null });
	});

	test("a word or a quoted phrase is full text", () => {
		expect(terms("iron")).toEqual([
			{ neg: false, field: null, values: ["iron"], start: 0, end: 4 },
		]);
		expect(terms('"iron farm"')[0]).toMatchObject({
			field: null,
			values: ["iron farm"],
		});
	});

	test("has takes a key, lowercased", () => {
		expect(terms("has:Tags")[0]).toMatchObject({
			field: "has",
			values: ["tags"],
		});
		expect(terms("has:tags,type")[0]).toMatchObject({
			values: ["tags", "type"],
		});
	});

	test("terms side by side are all kept, with their positions", () => {
		const parsed = terms("tags:a  -type:b x");
		expect(parsed.map((t) => [t.field, t.neg, t.start, t.end])).toEqual([
			["tags", false, 0, 6],
			["type", true, 8, 15],
			[null, false, 16, 17],
		]);
	});

	test("a repeated field is two terms, both of which must match", () => {
		expect(terms("tags:a tags:b").map((t) => t.values)).toEqual([["a"], ["b"]]);
	});

	test("brackets, and/or/not words are not allowed", () => {
		expect(errorOf("(tags:a)").at).toBe(0);
		expect(errorOf("tags:a (type:b)").at).toBe(7);
	});

	test("an unclosed quote is an error where it opens", () => {
		expect(errorOf('"iron farm')).toEqual({
			ok: false,
			error: "Missing closing quote",
			at: 0,
		});
	});

	test("a field without a value is an error after the colon", () => {
		expect(errorOf("tags:")).toEqual({
			ok: false,
			error: "Missing value after “tags:”",
			at: 5,
		});
		expect(errorOf("tags:a,,b").at).toBe(7);
	});

	test("a lone minus sign or empty quotes are errors", () => {
		expect(errorOf("-").at).toBe(0);
		expect(errorOf('""').at).toBe(0);
	});

	test("a text longer than the filter limit is an error", () => {
		const parsed = errorOf("a".repeat(MAX_FILTER_LENGTH + 1));
		expect(parsed.at).toBe(MAX_FILTER_LENGTH);
		expect(terms("a".repeat(MAX_FILTER_LENGTH))).toHaveLength(1);
	});

	test("never throws", () => {
		for (const text of ['"', 'tags:"', "::", "-tags:", 'a"b c"']) {
			expect(() => parsePageFilter(text)).not.toThrow();
		}
	});
});
