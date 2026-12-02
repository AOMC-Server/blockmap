import { describe, expect, test } from "bun:test";
import { parseBody } from "./markup";
import { parseTableBody, writeTableBody } from "./table";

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
		expect(parseTableBody(writeTableBody(model))).toEqual(model);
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
