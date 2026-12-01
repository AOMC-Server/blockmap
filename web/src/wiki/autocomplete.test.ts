import { describe, expect, test } from "bun:test";
import {
	applyDirective,
	applyLink,
	findTrigger,
	matchDirectives,
	type Trigger,
} from "./autocomplete";
import type { DirectiveDefinition } from "./registry";

const at = (text: string) => findTrigger(text, text.length);

describe("findTrigger", () => {
	test("a link being typed", () => {
		expect(at("See [[Iron fa")).toEqual({
			kind: "link",
			query: "Iron fa",
			start: 4,
			end: 13,
		});
		expect(at("[[")).toMatchObject({ kind: "link", query: "" });
	});

	test("a finished link is not a trigger", () => {
		expect(at("See [[Iron farm]] and")).toBeNull();
		expect(at("[[Iron|")).toBeNull();
		expect(at("[[Iron#")).toBeNull();
	});

	test("the caret decides, not the end of the text", () => {
		const text = "[[Iron]] tail";
		expect(findTrigger(text, 2)).toMatchObject({ kind: "link", query: "" });
		expect(findTrigger(text, 7)).toBeNull();
	});

	test("directive names after one, two or three colons", () => {
		expect(at("a :no")).toEqual({
			kind: "directive",
			query: "no",
			colons: 1,
			start: 2,
			end: 5,
		});
		expect(at("::ma")).toMatchObject({ colons: 2, query: "ma", start: 0 });
		expect(at("text\n:::wa")).toMatchObject({
			colons: 3,
			query: "wa",
			start: 5,
		});
	});

	test("colons inside words and URLs are not triggers", () => {
		expect(at("https://example.com")).toBeNull();
		expect(at("Time:12")).toBeNull();
		expect(at("Note: ")).toBeNull();
		expect(at(":")).toBeNull();
	});
});

describe("applying a suggestion", () => {
	test("a link is completed with its title and the caret after it", () => {
		const text = "See [[Iron fa and more";
		const trigger = findTrigger(text, 13) as Trigger;
		const edit = applyLink(text, trigger, "Iron farm");
		expect(edit.text).toBe("See [[Iron farm]] and more");
		expect(edit.caret).toBe(4 + "[[Iron farm]]".length);
	});

	test("a text directive gets its brackets, the caret inside", () => {
		const text = "a :no";
		const trigger = at(text) as Trigger & { kind: "directive" };
		const edit = applyDirective(text, trigger, "note");
		expect(edit.text).toBe("a :note[]");
		expect(edit.caret).toBe(2 + ":note[".length);
	});

	test("a leaf directive replaces the colons typed", () => {
		const text = "::ma";
		const trigger = at(text) as Trigger & { kind: "directive" };
		const edit = applyDirective(text, trigger, "map");
		expect(edit.text).toBe("::map");
		expect(edit.caret).toBe(5);
	});

	test("a container is closed and the caret waits on the blank line", () => {
		const text = "x\n:::spo";
		const trigger = at(text) as Trigger & { kind: "directive" };
		const edit = applyDirective(text, trigger, "spoiler");
		expect(edit.text).toBe("x\n:::spoiler\n\n:::");
		expect(edit.text.slice(0, edit.caret)).toBe("x\n:::spoiler\n");
	});
});

describe("matchDirectives", () => {
	const def = (
		name: string,
		forms: DirectiveDefinition["forms"],
		title = name,
	) =>
		({
			name,
			title,
			description: `${title} description.`,
			category: "Text",
			attributes: [],
			example: `:::${name}\n:::`,
			forms,
			render: () => null,
		}) as DirectiveDefinition;
	const defs = [
		def("note", ["container", "text"]),
		def("map", ["leaf"], "Map picture"),
		def("spoiler", ["container"]),
		def("warning", ["container"]),
		def("features", ["leaf"], "Feature table"),
	];

	test("names that start with the query, in the form the colons ask for", () => {
		expect(matchDirectives(defs, "", 3).map((d) => d.name)).toEqual([
			"note",
			"spoiler",
			"warning",
		]);
		expect(matchDirectives(defs, "N", 3).map((d) => d.name)).toEqual(["note"]);
		expect(matchDirectives(defs, "no", 1).map((d) => d.name)).toEqual(["note"]);
		expect(matchDirectives(defs, "ma", 2).map((d) => d.name)).toEqual(["map"]);
		expect(matchDirectives(defs, "ma", 3)).toEqual([]);
	});

	test("a word of the title matches too, after the names", () => {
		expect(matchDirectives(defs, "table", 2).map((d) => d.name)).toEqual([
			"features",
		]);
		expect(matchDirectives(defs, "pic", 2).map((d) => d.name)).toEqual(["map"]);
		expect(matchDirectives(defs, "ma", 2).map((d) => d.name)).toEqual(["map"]);
	});
});
