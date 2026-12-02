import { describe, expect, test } from "bun:test";
import { parseBody } from "./markup";
import {
	findTable,
	findTables,
	parseTableBody,
	writeTable,
	writeTableBody,
} from "./table";

const SRC = `! colspan=2 bg=yellow | Title
|-
| rowspan=2 | A
| B || C
|-
| - one
  - two`;

describe("parseTableBody", () => {
	test("rows, headers, spans, colours, several cells on a line, multi-line cells", () => {
		const { rows } = parseTableBody(SRC);
		expect(rows.length).toBe(3);
		expect(rows[0]?.[0]).toMatchObject({
			header: true,
			colspan: 2,
			bg: "yellow",
			body: "Title",
		});
		expect(rows[1]?.map((c) => c.body)).toEqual(["A", "B", "C"]);
		expect(rows[1]?.[0]?.rowspan).toBe(2);
		expect(rows[2]?.[0]?.body).toBe("- one\n  - two");
	});

	test("bad attributes are dropped and spans are bounded", () => {
		const c = parseTableBody("| colspan=999 bg=url(x) align=evil | x")
			.rows[0]?.[0];
		expect(c).toMatchObject({ colspan: 20, bg: null, align: null });
	});

	test("writing and reading again gives the same table", () => {
		const model = parseTableBody(SRC);
		expect(parseTableBody(writeTableBody(model)).rows).toEqual(model.rows);
	});
});

describe(":::table in a page", () => {
	test("becomes a table whose cells are Markdown", () => {
		const { tree, directiveCount } = parseBody(
			'::::table[Caption]{widths="30%,70%"}\n! Name\n! Items\n|-\n| **Bob**\n|\n:::note\nhi\n:::\n::::\n',
		);
		const t = tree.children[0] as never as {
			type: string;
			caption: string;
			widths: string[];
			children: { children: { children: { type: string }[] }[] }[];
		};
		expect(t.type).toBe("wikiTable");
		expect(t.caption).toBe("Caption");
		expect(t.widths).toEqual(["30%", "70%"]);
		expect(t.children[1]?.children[0]?.children[0]?.type).toBe("paragraph");
		expect(t.children[1]?.children[1]?.children[0]?.type).toBe(
			"containerDirective",
		);
		expect(directiveCount).toBe(2);
	});
});

describe("writeTable and findTable", () => {
	const block = {
		caption: "Farms",
		widths: "40%,60%",
		model: parseTableBody("! A\n! B\n|-\n|\n:::note\nhi\n:::\n| x"),
	};

	test("the fence is longer than any block inside, and the block is found again", () => {
		const src = writeTable(block);
		expect(src.startsWith('::::table[Farms]{widths="40%,60%"}')).toBe(true);
		const text = `Intro\n\n${src}\n\nAfter`;
		const found = findTable(text, text.indexOf("hi"));
		expect(found?.table.model.rows).toEqual(block.model.rows);
		expect(found?.table.caption).toBe(block.caption);
		expect(text.slice(found?.from, found?.to)).toBe(src);
		expect(findTable(text, 2)).toBeNull();
		expect(findTable(text, text.length)).toBeNull();
	});
});

describe("findTables", () => {
	test("every table block in order, each with its own range", () => {
		const a = writeTable({
			caption: "",
			widths: "",
			model: parseTableBody("| a"),
		});
		const b = writeTable({
			caption: "B",
			widths: "",
			model: parseTableBody("| b"),
		});
		const text = `${a}\n\nText\n\n${b}\n`;
		const found = findTables(text);
		expect(found.map((t) => text.slice(t.from, t.to))).toEqual([a, b]);
		expect(found[1]?.table.caption).toBe("B");
	});
});

describe("footnotes in a table", () => {
	test("a reference in a cell is a reference, its note is the page's", () => {
		const tree = parseBody(
			":::table\n| Items[^1]\n:::\n\n[^1]: the note\n",
		).tree;
		const cell = (
			tree.children[0] as never as {
				children: { children: { children: { type: string }[] }[] }[];
			}
		).children[0]?.children[0];
		expect(cell?.children.map((c) => c.type)).toEqual(["paragraph"]);
		expect(JSON.stringify(tree)).toContain('"footnoteReference"');
		expect(JSON.stringify(tree)).not.toContain(
			'"footnoteDefinition","position"',
		);
	});
});

describe("parsing again after an edit", () => {
	const cells = (body: string) =>
		JSON.stringify(parseBody(body).tree, (k, v) =>
			k === "position" ? undefined : v,
		);

	test("a changed cell is parsed again; the others are as a fresh parse makes them", () => {
		const before = ":::table\n| **a**\n| b[^1]\n:::\n\n[^1]: one\n";
		const after = ":::table\n| **a**\n| c[^1]\n:::\n\n[^1]: two\n";
		const fresh = cells(after);
		cells(before);
		expect(cells(after)).toBe(fresh);
		expect(cells(after)).toContain('"value":"c"');
	});
});

describe("where rows start", () => {
	test("each row's start in the page, for the editor to line the preview up by", () => {
		const text = "Intro\n\n:::table\n! A\n|-\n| b\n| c\n|-\n| d\n:::\n";
		const table = parseBody(text).tree.children[1] as never as {
			children: { position: { start: { offset: number } } }[];
		};
		const starts = table.children.map(
			(r) => text.slice(r.position.start.offset).split("\n")[0],
		);
		expect(starts).toEqual(["! A", "|-", "|-"]);
	});
});
