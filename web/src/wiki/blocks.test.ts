import { describe, expect, test } from "bun:test";
import { parseBody } from "@blockmap/shared/wiki";
import {
	attributeValue,
	dataBlockAttributes,
	dataBlockSource,
	leafSource,
	libraryPicturePath,
	orderColumns,
	pictureSource,
} from "./blocks";

/** The directive nodes of some source, as the parser reads them back. */
function directivesOf(source: string) {
	return parseBody(source).tree.children.flatMap((n) =>
		n.type === "leafDirective" || n.type === "containerDirective"
			? [{ name: n.name, attributes: n.attributes ?? {} }]
			: [],
	);
}

describe("leafSource", () => {
	test("writes the attributes so the parser reads the same values back", () => {
		const values = [
			"type:pin -has:owner",
			'page:"Iron farm"',
			"a & b &amp; c",
			"back\\slash",
			"braces } and { and = signs",
			"[brackets] and (parens)",
		];
		for (const value of values) {
			const source = leafSource("features", { filter: value });
			expect(directivesOf(source)).toEqual([
				{ name: "features", attributes: { filter: value } },
			]);
		}
	});

	test("empty values are left out, and no attributes means no braces", () => {
		expect(leafSource("map", { filter: "", dimension: "" })).toBe("::map");
		expect(leafSource("map", { filter: "has:page", dimension: "" })).toBe(
			'::map{filter="has:page"}',
		);
	});

	test("several attributes", () => {
		const source = leafSource("pages", { filter: "has:tags", sort: "updated" });
		expect(directivesOf(source)).toEqual([
			{ name: "pages", attributes: { filter: "has:tags", sort: "updated" } },
		]);
	});

	test("attributeValue escapes quotes and ampersands only", () => {
		expect(attributeValue('say "hi" & go')).toBe(
			'"say &quot;hi&quot; &amp; go"',
		);
	});
});

describe("dataBlockAttributes", () => {
	test("defaults are left out", () => {
		expect(
			dataBlockAttributes({
				name: "features",
				filter: "",
				columns: ["name", "layer", "coordinates"],
				sort: "name",
			}),
		).toEqual({});
		expect(
			dataBlockAttributes({ name: "pages", filter: "", sort: "title" }),
		).toEqual({});
		expect(
			dataBlockAttributes({
				name: "map",
				filter: "  ",
				area: "",
				dimension: "",
				caption: "",
			}),
		).toEqual({});
	});

	test("a map of an area, sized, with a caption", () => {
		const block = {
			name: "map",
			filter: "",
			area: "-10, 20, 30, -40",
			dimension: "overworld",
			caption: "The [old] town",
			width: "50%",
			align: "right",
		} as const;
		expect(dataBlockSource(block)).toBe(
			'::map[The old town]{dimension="overworld" area="-10,20,30,-40" width="50%" align="right"}',
		);
		const parsed = parseBody(dataBlockSource(block));
		expect(parsed.directiveCount).toBe(1);
	});

	test("a count is written to sit in the text", () => {
		expect(
			dataBlockSource({ name: "count", of: "pages", filter: "tags:build" }),
		).toBe(':count{of="pages" filter="tags:build"}');
		expect(dataBlockSource({ name: "count", of: "features", filter: "" })).toBe(
			":count{}",
		);
		expect(
			parseBody(dataBlockSource({ name: "count", of: "features", filter: "" }))
				.directiveCount,
		).toBe(1);
	});

	test("a picture with a caption and options", () => {
		expect(
			pictureSource("/files/a.png", "A", {
				caption: 'The "keep"',
				width: "300px",
				align: "left",
			}),
		).toBe('![A](/files/a.png "The ”keep”"){width=300px align=left}');
	});

	test("chosen columns, sort and filter are written", () => {
		expect(
			dataBlockAttributes({
				name: "features",
				filter: " has:page ",
				columns: ["name", "owner", "page"],
				sort: "owner",
			}),
		).toEqual({
			filter: "has:page",
			columns: "name,owner,page",
			sort: "owner",
		});
		expect(
			dataBlockAttributes({
				name: "pages",
				filter: "tags:build",
				sort: "updated",
			}),
		).toEqual({ filter: "tags:build", sort: "updated" });
	});

	test("the source of a data block reads back as the same directive", () => {
		const source = dataBlockSource({
			name: "features",
			filter: 'page:"Iron farm" -has:owner',
			columns: ["name", "page"],
			sort: "page",
		});
		expect(directivesOf(source)).toEqual([
			{
				name: "features",
				attributes: {
					filter: 'page:"Iron farm" -has:owner',
					columns: "name,page",
					sort: "page",
				},
			},
		]);
	});
});

describe("orderColumns", () => {
	test("keeps the table's column order whatever order they were picked in", () => {
		expect(
			orderColumns(["name", "owner", "page", "summary"], ["summary", "name"]),
		).toEqual(["name", "summary"]);
	});
});

describe("libraryPicturePath", () => {
	test("accepts a path in the library, with or without /files", () => {
		expect(libraryPicturePath("/files/wiki-images/spawn.png")).toBe(
			"/files/wiki-images/spawn.png",
		);
		expect(libraryPicturePath("/wiki-images/spawn.png")).toBe(
			"/files/wiki-images/spawn.png",
		);
		expect(libraryPicturePath("  wiki-images/spawn.png ")).toBe(
			"/files/wiki-images/spawn.png",
		);
	});

	test("names with spaces and brackets are encoded, and kept as they are once encoded", () => {
		expect(libraryPicturePath("/wiki-images/My Map (1).png")).toBe(
			"/files/wiki-images/My%20Map%20%281%29.png",
		);
		expect(libraryPicturePath("/wiki-images/My%20Map.png")).toBe(
			"/files/wiki-images/My%20Map.png",
		);
	});

	test("a share key after the name is kept", () => {
		expect(libraryPicturePath("/files/a/b.png?key=abc")).toBe(
			"/files/a/b.png?key=abc",
		);
	});

	test("refuses what is not a file in the library", () => {
		for (const bad of [
			"",
			"   ",
			"https://example.com/a.png",
			"//example.com/a.png",
			"/files/",
			"/files/folder/",
		]) {
			expect(libraryPicturePath(bad)).toBeNull();
		}
	});

	test("the picture markdown reads back as the same image", () => {
		const url = libraryPicturePath("/wiki-images/Spawn Plaza.png") ?? "";
		const parsed = parseBody(pictureSource(url, "The [plaza]\n at dawn"));
		const image = parsed.tree.children[0];
		expect(image?.type).toBe("paragraph");
		const node = image?.type === "paragraph" ? image.children[0] : undefined;
		expect(node?.type === "image" && node.url).toBe(
			"/files/wiki-images/Spawn%20Plaza.png",
		);
		expect(node?.type === "image" && node.alt).toBe("The plaza at dawn");
	});
});
