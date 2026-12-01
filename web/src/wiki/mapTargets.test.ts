import { describe, expect, test } from "bun:test";
import type { DirectiveFeature } from "@blockmap/shared/wikiApi";
import {
	hasPopupText,
	linksElsewhere,
	nameFilter,
	newPageBody,
	targetLabel,
} from "./mapTargets";

const feature = (over: Partial<DirectiveFeature>): DirectiveFeature =>
	({
		id: 1,
		name: "Gate",
		type: "pin",
		dimension: "overworld",
		layer: { id: 1, name: "Bases", color: "red" },
		owner: null,
		builders: [],
		coordinates: [10, 20],
		page: null,
		summary: "",
		...over,
	}) as DirectiveFeature;

const page = (slug: string) => ({
	id: 2,
	slug,
	title: slug.replaceAll("_", " "),
	section: null,
	summary: "",
	deleted: false,
});

describe("nameFilter", () => {
	test("quotes the typed words as one phrase", () => {
		expect(nameFilter("Frost keep")).toBe('"Frost keep"');
	});

	test("reads nothing as a field or an operator", () => {
		expect(nameFilter("type:pin -gate")).toBe('"type:pin -gate"');
	});

	test("drops quotes and extra spaces", () => {
		expect(nameFilter('  say  "hi"  ')).toBe('"say hi"');
	});

	test("is empty for blank text", () => {
		expect(nameFilter("   ")).toBe("");
		expect(nameFilter('""')).toBe("");
	});
});

describe("linksElsewhere", () => {
	test("is null for a feature with no page link", () => {
		expect(linksElsewhere(feature({}), "Gate")).toBeNull();
	});

	test("is null when it already links to the page being linked", () => {
		expect(linksElsewhere(feature({ page: page("Gate") }), "gate")).toBeNull();
	});

	test("names the other page it links to", () => {
		const other = page("Old_gate");
		expect(linksElsewhere(feature({ page: other }), "Gate")).toBe(other);
	});
});

describe("hasPopupText", () => {
	test("a feature with a summary and no page link has popup text", () => {
		expect(hasPopupText(feature({ summary: "A gate." }))).toBe(true);
	});

	test("a feature with a page link does not (its summary is the page's)", () => {
		expect(
			hasPopupText(feature({ summary: "A gate.", page: page("Gate") })),
		).toBe(false);
	});

	test("a feature with no text has none", () => {
		expect(hasPopupText(feature({ summary: "  " }))).toBe(false);
	});
});

describe("newPageBody", () => {
	test("a layer or a player gets the sentence the map uses for it", () => {
		expect(newPageBody({ kind: "layer", id: 1, name: "Bases" }, null)).toBe(
			"Bases is a layer on the map.",
		);
		expect(
			newPageBody(
				{ kind: "player", player: { id: 3, uuid: "u", name: "Alex" } },
				null,
			),
		).toBe("Alex is a player on the map.");
	});

	test("features keep the popup text that is moved into the page", () => {
		expect(
			newPageBody(
				{ kind: "features", features: [feature({})] },
				"Built *1820*.",
			),
		).toBe("Built *1820*.");
	});

	test("with nothing to say the page starts empty", () => {
		expect(newPageBody(null, null)).toBe("");
		expect(newPageBody({ kind: "features", features: [] }, null)).toBe("");
	});
});

describe("targetLabel", () => {
	test("names the target", () => {
		expect(targetLabel({ kind: "features", features: [feature({})] })).toBe(
			"1 feature",
		);
		expect(
			targetLabel({
				kind: "features",
				features: [feature({ id: 1 }), feature({ id: 2 })],
			}),
		).toBe("2 features");
		expect(targetLabel({ kind: "layer", id: 1, name: "Bases" })).toBe(
			"the layer Bases",
		);
		expect(
			targetLabel({
				kind: "player",
				player: { id: 3, uuid: "u", name: "Alex" },
			}),
		).toBe("Alex");
	});
});
