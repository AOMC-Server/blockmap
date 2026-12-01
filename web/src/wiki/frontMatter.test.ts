import { describe, expect, test } from "bun:test";
import { parseBody } from "@blockmap/shared/wiki";
import {
	cleanValue,
	isPropertyKey,
	readFrontMatter,
	sameProperties,
	validProperties,
	writeFrontMatter,
} from "./frontMatter";

describe("readFrontMatter", () => {
	test("reads the properties at the top, keys lower-cased and values trimmed", () => {
		const fm = readFrontMatter(
			"---\nTags:  spawn, plaza \nimage: /files/a.png\n---\nText\n",
		);
		expect(fm).toEqual({
			present: true,
			properties: [
				{ key: "tags", value: "spawn, plaza" },
				{ key: "image", value: "/files/a.png" },
			],
			rest: "Text\n",
		});
	});

	test("a body without a block is all text", () => {
		const body = "Just text\n---\nkey: value\n";
		expect(readFrontMatter(body)).toEqual({
			present: false,
			properties: [],
			rest: body,
		});
	});

	test("an empty block, a bad key or a line without a colon is not front matter", () => {
		for (const body of [
			"---\n---\nText",
			"---\nBad Key!: x\n---\nText",
			"---\njust a line\n---\nText",
			"---\ntags: x\nText without a closing line",
		]) {
			expect(readFrontMatter(body)).toEqual({
				present: false,
				properties: [],
				rest: body,
			});
		}
	});

	test("the rest is kept exactly, with CRLF line ends and blank lines", () => {
		const rest = "\n# Title\r\n\r\nSome text\r\n";
		expect(readFrontMatter(`---\r\ntags: a\r\n---\r\n${rest}`).rest).toBe(rest);
		expect(readFrontMatter("---\ntags: a\n---").rest).toBe("");
	});

	test("agrees with the shared parser on what the properties are", () => {
		const bodies = [
			"---\ntags: spawn, plaza\nimage: /files/x.png\n---\n# Hi\n",
			"---\nbuilt by: Omil\n---\nText",
			"---\r\nkey: value\r\n---\r\nText",
			"---\n\ntags: a\n\n---\nText",
			"---\nvalue: has: colons: in it\n---\n",
			"No block\n",
			"---\nnot: closed\n",
		];
		for (const body of bodies) {
			const mine = readFrontMatter(body).properties;
			const shared = parseBody(body).properties;
			expect(Object.fromEntries(mine.map((p) => [p.key, p.value]))).toEqual(
				shared,
			);
		}
	});
});

describe("writeFrontMatter", () => {
	test("round trip: what is written is read back, and the text is kept", () => {
		const text = "# Spawn\n\nThe plaza.\n\n## Overview\n\n- one\n- two\n";
		const props = [
			{ key: "tags", value: "spawn, plaza" },
			{ key: "image", value: "/files/wiki-images/spawn.png" },
		];
		const written = writeFrontMatter(text, props);
		const fm = readFrontMatter(written);
		expect(fm.present).toBe(true);
		expect(fm.properties).toEqual(props);
		expect(fm.rest).toBe(text);
		expect(parseBody(written).properties).toEqual({
			tags: "spawn, plaza",
			image: "/files/wiki-images/spawn.png",
		});
	});

	test("replaces an existing block and keeps the body after it", () => {
		const body = "---\ntags: old\n---\nKept text\n";
		expect(writeFrontMatter(body, [{ key: "tags", value: "new" }])).toBe(
			"---\ntags: new\n---\nKept text\n",
		);
	});

	test("no properties takes the block away and keeps the rest", () => {
		expect(writeFrontMatter("---\ntags: a\n---\nText", [])).toBe("Text");
		expect(writeFrontMatter("Text only", [])).toBe("Text only");
	});

	test("adds a block to a body without one", () => {
		expect(writeFrontMatter("Text", [{ key: "tags", value: "a" }])).toBe(
			"---\ntags: a\n---\nText",
		);
	});

	test("invalid keys are left out and values are one line", () => {
		const written = writeFrontMatter("", [
			{ key: " Tags ", value: "a,\n b" },
			{ key: "Bad Key!", value: "x" },
			{ key: "", value: "" },
		]);
		expect(written).toBe("---\ntags: a, b\n---\n");
		expect(readFrontMatter(written).properties).toEqual([
			{ key: "tags", value: "a, b" },
		]);
	});
});

describe("helpers", () => {
	test("keys", () => {
		expect(isPropertyKey("built by")).toBe(true);
		expect(isPropertyKey("__proto__")).toBe(false);
		expect(isPropertyKey("")).toBe(false);
		expect(isPropertyKey("A")).toBe(false);
	});

	test("cleanValue joins lines", () => {
		expect(cleanValue("  one\n two  ")).toBe("one two");
	});

	test("validProperties normalises and drops invalid keys", () => {
		expect(
			validProperties([
				{ key: "TAGS", value: " a " },
				{ key: "no!", value: "x" },
			]),
		).toEqual([{ key: "tags", value: "a" }]);
	});

	test("sameProperties compares normalised values", () => {
		expect(
			sameProperties(
				[{ key: "tags", value: "a" }],
				[{ key: "tags", value: "a" }],
			),
		).toBe(true);
		expect(
			sameProperties(
				[{ key: "tags", value: "a" }],
				[{ key: "tags", value: "b" }],
			),
		).toBe(false);
		expect(sameProperties([], [{ key: "tags", value: "" }])).toBe(false);
	});
});
