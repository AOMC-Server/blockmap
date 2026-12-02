import { describe, expect, test } from "bun:test";
import type { Nodes } from "mdast";
import {
	hasSection,
	parseBody,
	pictureOptions,
	plainText,
	propertyValues,
	sectionSummary,
} from "./markup";

function find(node: Nodes, type: string): Nodes[] {
	const out: Nodes[] = [];
	const visit = (n: Nodes) => {
		if (n.type === type) out.push(n);
		if ("children" in n) for (const c of n.children as Nodes[]) visit(c);
	};
	visit(node);
	return out;
}

describe("front matter", () => {
	test("valid", () => {
		const p = parseBody(
			"---\nTags: a, b\nimage: /files/x.png\n---\nHello world\n",
		);
		expect(p.properties).toEqual({ tags: "a, b", image: "/files/x.png" });
		expect(p.summary).toBe("Hello world");
		expect(p.tree.children).toHaveLength(1);
	});

	test("CRLF, blank lines, colons in values", () => {
		const p = parseBody(
			"---\r\nsite: https://a.b/c\r\n\r\nx y: 1\r\n---\r\nText",
		);
		expect(p.properties).toEqual({ site: "https://a.b/c", "x y": "1" });
		expect(p.summary).toBe("Text");
	});

	test("none", () => {
		const p = parseBody("Hello");
		expect(p.properties).toEqual({});
		expect(p.summary).toBe("Hello");
	});

	test("malformed stays body", () => {
		for (const body of [
			"---\na: b\nHello",
			"---\nno colon\n---\nHello",
			"---\nBad/Key: x\n---\nHello",
			"---\n__proto__: x\n---\nHello",
			"---\n---\nHello",
			"---\n",
		]) {
			const p = parseBody(body);
			expect(p.properties).toEqual({});
			expect(p.tree.children.length).toBeGreaterThan(0);
		}
	});

	test("propertyValues", () => {
		expect(propertyValues(" a, b ,, c,")).toEqual(["a", "b", "c"]);
		expect(propertyValues("")).toEqual([]);
	});
});

describe("wiki links", () => {
	const link = (md: string) =>
		find(parseBody(md).tree, "wikiLink")[0] as never as {
			slug: string;
			section: string | null;
			children: { value: string }[];
		};

	test("plain", () => {
		const l = link("See [[iron farm]] now");
		expect(l.slug).toBe("Iron_farm");
		expect(l.section).toBeNull();
		expect(l.children.map((c) => c.value)).toEqual(["iron farm"]);
	});

	test("section", () => {
		const l = link("[[Iron farm#Build Steps]]");
		expect(l.slug).toBe("Iron_farm");
		expect(l.section).toBe("build-steps");
		expect(l.children[0]?.value).toBe("Iron farm § Build Steps");
	});

	test("label", () => {
		const l = link("[[Iron farm#Steps|the steps]]");
		expect(l.slug).toBe("Iron_farm");
		expect(l.section).toBe("steps");
		expect(l.children[0]?.value).toBe("the steps");
	});

	test("same page", () => {
		const l = link("[[#Build Steps]]");
		expect(l.slug).toBe("");
		expect(l.section).toBe("build-steps");
		expect(l.children[0]?.value).toBe("Build Steps");
	});

	test("surrounding text is kept", () => {
		const p = parseBody("a [[B]] c [[D|d]] e");
		const para = p.tree.children[0] as { children: { type: string }[] };
		expect(para.children.map((c) => c.type)).toEqual([
			"text",
			"wikiLink",
			"text",
			"wikiLink",
			"text",
		]);
		expect(p.text).toBe("a B c d e");
	});

	test("not in code", () => {
		const p = parseBody("`[[A]]`\n\n```\n[[B]]\n```\n");
		expect(find(p.tree, "wikiLink")).toHaveLength(0);
		expect(p.links).toEqual([]);
	});

	test("not inside links and not empty", () => {
		const p = parseBody("[x [[A]]](https://a.b) [[]] [[|x]] [[ ]]");
		expect(find(p.tree, "wikiLink")).toHaveLength(0);
	});

	test("in table cells and headings", () => {
		const p = parseBody("| a |\n|---|\n| [[B]] |\n\n## See [[C]]\n");
		expect(find(p.tree, "wikiLink")).toHaveLength(2);
		expect(p.sections[0]?.title).toBe("See C");
	});
});

describe("markup", () => {
	test("raw HTML stays text", () => {
		const p = parseBody(
			"<div>hi</div>\n\nsome <b>bold</b> <script>x</script>\n",
		);
		expect(find(p.tree, "html")).toHaveLength(0);
		expect(p.text).toContain("<div>hi</div>");
		expect(p.text).toContain("<b>bold</b>");
		expect(p.summary).toBe("<div>hi</div>");
	});

	test("autolinks still work", () => {
		const p = parseBody("<https://a.b> and https://c.d");
		expect(find(p.tree, "link")).toHaveLength(2);
	});

	test("GFM", () => {
		const p = parseBody(
			"| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~ x[^1]\n\n[^1]: note\n",
		);
		expect(find(p.tree, "table")).toHaveLength(1);
		expect(find(p.tree, "delete")).toHaveLength(1);
		expect(find(p.tree, "footnoteReference")).toHaveLength(1);
		expect(find(p.tree, "footnoteDefinition")).toHaveLength(1);
		expect(p.text).toContain("a b");
		expect(p.text).toContain("1 2");
		expect(p.text).toContain("note");
	});

	test("directives, all three forms", () => {
		const p = parseBody(
			'Some :badge[new]{color=red} text\n\n::map{filter="type:pin"}\n\n:::note\nInside\n:::\n',
		);
		expect(find(p.tree, "textDirective")).toHaveLength(1);
		expect(find(p.tree, "leafDirective")).toHaveLength(1);
		expect(find(p.tree, "containerDirective")).toHaveLength(1);
		expect(p.directiveCount).toBe(3);
		const leaf = find(p.tree, "leafDirective")[0] as never as {
			name: string;
			attributes: Record<string, string>;
		};
		expect(leaf.name).toBe("map");
		expect(leaf.attributes.filter).toBe("type:pin");
	});

	test("directive names are not in the text", () => {
		const p = parseBody(":::warning\nCareful\n:::\n\n:badge[new]");
		expect(p.text).toContain("Careful");
		expect(p.text).toContain("new");
		expect(p.text).not.toContain("warning");
		expect(p.text).not.toContain("badge");
	});
});

describe("prose is not a directive", () => {
	const prose = [
		"Note:this",
		"ratio 1:2",
		"at 12:30",
		"see:here",
		"see :smile",
		":smile",
		"a:b",
		"Café\u0301:x[y]",
		"Note:this[x]{k=v} end",
	];

	test("no directive nodes, and the text is the source", () => {
		for (const md of prose) {
			const p = parseBody(md);
			expect(find(p.tree, "textDirective")).toHaveLength(0);
			expect(p.directiveCount).toBe(0);
			expect(p.text).toBe(md);
		}
	});

	test("prose inside a paragraph keeps the source", () => {
		const md = "Meet at 12:30, ratio 1:2, Note:this and see:here.";
		const p = parseBody(md);
		expect(find(p.tree, "textDirective")).toHaveLength(0);
		expect(p.text).toBe(md);
		expect(plainText(md)).toBe(md);
		expect(p.summary).toBe(md);
	});

	test("literal source is one text node, with wiki links still linked", () => {
		const p = parseBody("Ask:[[Iron farm]] and Note:this[x]");
		const para = p.tree.children[0] as { children: { type: string }[] };
		expect(para.children.map((c) => c.type)).toEqual([
			"text",
			"wikiLink",
			"text",
		]);
		expect(p.links).toEqual([{ slug: "Iron_farm", section: null }]);
		expect(p.text).toBe("Ask:Iron farm and Note:this[x]");
	});

	test("real text directives still parse", () => {
		for (const md of [
			"Some :badge[new] text",
			"Some :badge{color=red} text",
			":badge[new]{color=red} at line start",
			" :spoiler[x]",
			"(:note[x])",
			'"quoted":note[x]',
			"tab\t:note[x]",
			"a :b{c=d}",
		]) {
			expect(find(parseBody(md).tree, "textDirective")).toHaveLength(1);
		}
	});

	test("a directive after a word character is prose, but the next one is not", () => {
		const p = parseBody("Note:this and :badge[new]");
		expect(find(p.tree, "textDirective")).toHaveLength(1);
		expect(p.directiveCount).toBe(1);
		expect(p.text).toBe("Note:this and new");
	});

	test("leaf and container directives are unaffected by prose", () => {
		const p = parseBody(
			"Note:this\n\n::map{filter=pin}\n\n:::note\nInside a:b\n:::\n",
		);
		expect(find(p.tree, "leafDirective")).toHaveLength(1);
		expect(find(p.tree, "containerDirective")).toHaveLength(1);
		expect(p.directiveCount).toBe(2);
		expect(p.text).toContain("Inside a:b");
	});

	test("many prose colons do not count toward the directive limit", () => {
		const md = Array.from({ length: 60 }, () => "a:b").join(" ");
		expect(parseBody(md).directiveCount).toBe(0);
		expect(parseBody(`${md}\n\n:note[x]`).directiveCount).toBe(1);
	});

	test("sections and summaries come from the source", () => {
		const body = "Note:this ratio 1:2\n\n## See:here\n\nAt 12:30 :smile\n";
		const p = parseBody(body);
		expect(p.summary).toBe("Note:this ratio 1:2");
		expect(p.sections[0]?.title).toBe("See:here");
		expect(sectionSummary(body, "seehere")).toBe("At 12:30 :smile");
	});
});

describe("sections", () => {
	test("auto anchors, duplicates, depth", () => {
		const p = parseBody(
			"# Top\n\n## Build Steps\n\n### Build Steps\n\n#### Sub *x*\n",
		);
		expect(p.sections).toEqual([
			{ anchor: "top", title: "Top", depth: 2 },
			{ anchor: "build-steps", title: "Build Steps", depth: 2 },
			{ anchor: "build-steps-1", title: "Build Steps", depth: 3 },
			{ anchor: "sub-x", title: "Sub x", depth: 4 },
		]);
		const ids = find(p.tree, "heading").map(
			(h) => (h as never as { data: { id: string } }).data.id,
		);
		expect(ids).toEqual(["top", "build-steps", "build-steps-1", "sub-x"]);
		const depths = find(p.tree, "heading").map(
			(h) => (h as never as { depth: number }).depth,
		);
		expect(depths[0]).toBe(2);
	});

	test("explicit anchor", () => {
		const p = parseBody(
			"## Build Steps {#steps}\n\n## Other {#steps}\n\n## Plain\n",
		);
		expect(p.sections.map((s) => s.anchor)).toEqual([
			"steps",
			"steps-1",
			"plain",
		]);
		expect(p.sections[0]?.title).toBe("Build Steps");
		expect(p.text).not.toContain("{#");
	});

	test("hasSection", () => {
		const p = parseBody("## A b\n");
		expect(hasSection(p, "a-b")).toBe(true);
		expect(hasSection(p, "nope")).toBe(false);
	});

	test("wiki link anchors match heading anchors", () => {
		const p = parseBody("## Build Steps\n\n[[#Build Steps]]");
		const l = find(p.tree, "wikiLink")[0] as never as { section: string };
		expect(hasSection(p, l.section)).toBe(true);
	});
});

describe("summary", () => {
	test("first paragraph before the first heading, as source", () => {
		const p = parseBody("First *para*\nstill.\n\nSecond\n\n## H\n\nThird\n");
		expect(p.summary).toBe("First *para*\nstill.");
	});

	test("none before a heading", () => {
		expect(parseBody("## H\n\nText\n").summary).toBe("");
		expect(parseBody("").summary).toBe("");
	});

	test("skips non-paragraphs", () => {
		expect(parseBody("::map\n\n- item\n\nReal one\n").summary).toBe("Real one");
	});

	test("popup text round-trips", () => {
		const popup = "**bold** [x](https://a.b)";
		expect(parseBody(popup).summary).toBe(popup);
	});

	test("with front matter", () => {
		expect(parseBody("---\na: b\n---\nHi [[X]]\n").summary).toBe("Hi [[X]]");
	});

	test("sectionSummary", () => {
		const body =
			"Intro\n\n## One\n\nOne text\n\n### Sub\n\nSub text\n\n## Two\n\nTwo *text*\n\n## Empty\n";
		expect(sectionSummary(body, "one")).toBe("One text");
		expect(sectionSummary(body, "sub")).toBe("Sub text");
		expect(sectionSummary(body, "two")).toBe("Two *text*");
		expect(sectionSummary(body, "empty")).toBe("");
		expect(sectionSummary(body, "missing")).toBe("");
		expect(sectionSummary("## A\n\n### B\n\nb\n", "a")).toBe("b");
		expect(sectionSummary("---\nk: v\n---\n## A\n\nx\n", "a")).toBe("x");
	});
});

describe("links", () => {
	test("wiki links and /wiki/ URLs, distinct, in order", () => {
		const p = parseBody(
			[
				"[[Beta]] [a](/wiki/Alpha#top) [[beta]] [[Beta#Part]] [[#same]]",
				"[b](/wiki/Caf%C3%A9_x#Sec%20one) [c](/wiki/Alpha#top) [[Alpha]]",
				"[ext](https://a.b/wiki/Zed) [map](/map?x=1) [[Special:AllPages]] [s](/wiki/Special:Tags)",
				"[d](/wiki/Bad%E0%A4%A)",
			].join("\n"),
		);
		expect(p.links).toEqual([
			{ slug: "Beta", section: null },
			{ slug: "Alpha", section: "top" },
			{ slug: "Beta", section: "part" },
			{ slug: "Café_x", section: "Sec one" },
			{ slug: "Alpha", section: null },
		]);
	});

	test("reference definitions", () => {
		const p = parseBody("[x][r]\n\n[r]: /wiki/Foo_bar?x=1#s\n");
		expect(p.links).toEqual([{ slug: "Foo_bar", section: "s" }]);
	});
});

describe("text", () => {
	test("includes property values and block breaks", () => {
		const p = parseBody(
			"---\ntags: a, b\n---\n# Head\n\nOne **two**\n\n- x\n- y\n\n`code`",
		);
		expect(p.text).toBe("a, b\nHead\nOne two\nx\ny\ncode");
	});

	test("plainText", () => {
		expect(
			plainText(
				"Hello **world**, see [[Iron farm|farm]] and [x](https://a.b).\n\nNext",
			),
		).toBe("Hello world, see farm and x. Next");
		expect(plainText("")).toBe("");
	});
});

describe("pictures", () => {
	test("options after an image size and place it", () => {
		const tree = parseBody("![a](/files/a.png){width=300 align=left} b").tree;
		const [img] = find(tree, "image");
		expect(img?.data).toEqual({ picture: { width: "300px", align: "left" } });
		expect(
			find(tree, "text").map((t) => (t as { value: string }).value),
		).toEqual([" b"]);
	});

	test("widths in pixels or a share, capped", () => {
		expect(pictureOptions("width=40%")).toEqual({ width: "40%" });
		expect(pictureOptions("width=300px")).toEqual({ width: "300px" });
		expect(pictureOptions('width="150%"')).toEqual({ width: "100%" });
		expect(pictureOptions("align=center")).toEqual({ align: "center" });
		expect(pictureOptions("width=big")).toBeNull();
		expect(pictureOptions("align=top")).toBeNull();
		expect(pictureOptions("colour=red")).toBeNull();
		expect(pictureOptions("width=3 junk")).toBeNull();
	});

	test("a summary is the first paragraph with words, not a picture", () => {
		const body =
			"![p](/files/p.png)\n\nThe **keep** stands.\n\n## Later\n\n![q](/files/q.png)\n\nIt fell.";
		expect(parseBody(body).summary).toBe("The **keep** stands.");
		expect(sectionSummary(body, "later")).toBe("It fell.");
	});
});

describe("links to players", () => {
	test("[[Player:Name]] reads as the name, underscores kept", () => {
		const tree = parseBody(
			"Ask [[Player:Steve_01]] or [[Player:Alex|her]].",
		).tree;
		const links = find(tree, "wikiLink") as unknown as {
			slug: string;
			children: { value: string }[];
		}[];
		expect(links.map((l) => l.slug)).toEqual([
			"Player:Steve_01",
			"Player:Alex",
		]);
		expect(links.map((l) => l.children[0]?.value)).toEqual(["Steve_01", "her"]);
	});
});

describe("player links with a UUID", () => {
	const U = "91ceb56f-4c48-4e21-b865-2b07d316950d";

	test("[[Player:Name?uuid=…]] is that player, shown by name, whatever they are called now", () => {
		const tree = parseBody(
			`See [[Player:Omil?uuid=${U}]] and [[Player:Omil?uuid=${U.replaceAll("-", "").toUpperCase()}#Builds|his builds]].`,
		).tree;
		const links = find(tree, "wikiLink") as unknown as {
			slug: string;
			section: string | null;
			uuid: string | null;
			children: { value: string }[];
		}[];
		expect(links.map((l) => l.slug)).toEqual(["Player:Omil", "Player:Omil"]);
		expect(links.map((l) => l.uuid)).toEqual([U, U]);
		expect(links.map((l) => l.section)).toEqual([null, "builds"]);
		expect(links.map((l) => l.children[0]?.value)).toEqual([
			"Omil",
			"his builds",
		]);
	});

	test("the UUID is kept in the links of the page, only for players", () => {
		const parsed = parseBody(
			`[[Player:Omil?uuid=${U}]] [[Spawn?uuid=${U}]] [x](/wiki/Player:Alex?uuid=${U})`,
		);
		expect(parsed.links).toEqual([
			{ slug: "Player:Omil", section: null, uuid: U },
			{ slug: `Spawn?uuid=${U}`, section: null },
			{ slug: "Player:Alex", section: null, uuid: U },
		]);
	});

	test("a link without one is as before, and a bad UUID stays part of the title", () => {
		const links = find(
			parseBody("[[Player:Omil]] [[Player:Omil?uuid=nope]]").tree,
			"wikiLink",
		) as unknown as { slug: string; uuid: string | null }[];
		expect(links[0]).toMatchObject({ slug: "Player:Omil", uuid: null });
		expect(links[1]?.uuid).toBeNull();
	});
});
