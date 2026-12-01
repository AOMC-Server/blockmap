import { describe, expect, test } from "bun:test";
import { parseBody, type Section } from "@blockmap/shared/wiki";
import {
	type PageRef,
	pageInput,
	pageIssueOf,
	pageRefOf,
	samePageRef,
	sectionChoices,
	sectionTree,
} from "./pageLinks";

const ref = (slug: string, section: string | null = null): PageRef => ({
	slug,
	title: slug.replace(/_/g, " "),
	section,
});

describe("pageRefOf and pageInput", () => {
	test("a view and a section make a reference, and the input is what the server takes", () => {
		const r = pageRefOf({ slug: "Iron_farm", title: "Iron farm" }, "Build");
		expect(r).toEqual({
			slug: "Iron_farm",
			title: "Iron farm",
			section: "Build",
		});
		expect(pageInput(r)).toEqual({ slug: "Iron_farm", section: "Build" });
	});

	test("a deleted page's reference says so, and its input is still the link", () => {
		const r = pageRefOf(
			{ slug: "Iron_farm", title: "Iron farm", deleted: true },
			null,
		);
		expect(r).toEqual({
			slug: "Iron_farm",
			title: "Iron farm",
			section: null,
			deleted: true,
		});
		expect(pageInput(r)).toEqual({ slug: "Iron_farm", section: null });
	});

	test("no view is no reference, and no reference is no input", () => {
		expect(pageRefOf(null, null)).toBeNull();
		expect(pageInput(null)).toBeNull();
	});
});

describe("samePageRef", () => {
	test("compares the page and the section, not the title", () => {
		expect(samePageRef(ref("A"), ref("A"))).toBe(true);
		expect(samePageRef(ref("A"), ref("A", "x"))).toBe(false);
		expect(samePageRef(ref("A"), ref("B"))).toBe(false);
		expect(samePageRef(null, null)).toBe(true);
		expect(samePageRef(ref("A"), null)).toBe(false);
	});
});

describe("pageIssueOf", () => {
	test("finds the message of a page issue, and ignores other paths", () => {
		expect(
			pageIssueOf({
				error: "invalid request",
				issues: [
					{ path: ["name"], message: "too long" },
					{ path: ["page", "slug"], message: "There is no page “X”." },
				],
			}),
		).toBe("There is no page “X”.");
		expect(
			pageIssueOf({
				error: "invalid request",
				issues: [{ path: ["page"], message: "one or the other" }],
			}),
		).toBe("one or the other");
		expect(pageIssueOf({ error: "forbidden" })).toBeNull();
		expect(pageIssueOf(null)).toBeNull();
	});
});

describe("sectionChoices", () => {
	const sections: Section[] = [
		{ anchor: "history", title: "History", depth: 2 },
		{ anchor: "the-build", title: "The build", depth: 3 },
	];

	test("labels each section by its heading, indented by depth", () => {
		const out = sectionChoices(sections, null);
		expect(out.map((c) => c.anchor)).toEqual(["history", "the-build"]);
		expect(out[0]?.label).toBe("History");
		expect(out[1]?.label).toBe("\u00a0\u00a0The build");
	});

	test("keeps a section the link names that the page no longer has", () => {
		const out = sectionChoices(sections, "gone");
		expect(out.at(-1)).toEqual({
			anchor: "gone",
			label: "gone (not in the page)",
		});
		expect(sectionChoices(sections, "history")).toHaveLength(2);
	});
});

describe("sectionTree", () => {
	const body = [
		"Intro text.",
		"",
		"## Build",
		"",
		"Built in 2025.",
		"",
		"### Details",
		"",
		"Deep detail.",
		"",
		"## History",
		"",
		"Old text.",
	].join("\n");

	test("is the heading and what is under it, up to the next heading of the same level", () => {
		const tree = sectionTree(parseBody(body).tree, "build");
		expect(tree).not.toBeNull();
		const text = tree?.children.map((n) => n.type);
		expect(text).toEqual(["heading", "paragraph", "heading", "paragraph"]);
		expect(tree?.children[0]).toMatchObject({ type: "heading", depth: 2 });
	});

	test("runs to the end of the page for the last section", () => {
		const tree = sectionTree(parseBody(body).tree, "history");
		expect(tree?.children).toHaveLength(2);
	});

	test("is null for a heading the page does not have", () => {
		expect(sectionTree(parseBody(body).tree, "nope")).toBeNull();
		expect(sectionTree(parseBody("No headings.").tree, "x")).toBeNull();
	});
});
