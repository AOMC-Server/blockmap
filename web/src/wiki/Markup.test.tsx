import { describe, expect, test } from "bun:test";
import { parseBody } from "@blockmap/shared/wiki";
import { Fragment, type VNode } from "preact";
import type { MarkupContext } from "./context";
import "./directives";
import { registerDirective } from "./registry";
import { createState, Footnotes, renderNode } from "./render";

const ORIGIN = "https://map.example.com";

const escapeHtml = (s: string) =>
	s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const VOID = new Set(["br", "hr", "img", "input"]);

/** Renders vnodes to a string. Components are called directly, so only those without hooks work. */
function html(node: unknown): string {
	if (node === null || node === undefined || typeof node === "boolean")
		return "";
	if (typeof node === "string" || typeof node === "number")
		return escapeHtml(String(node));
	if (Array.isArray(node)) return node.map(html).join("");
	const v = node as VNode<Record<string, unknown>>;
	const props = v.props ?? {};
	if (typeof v.type === "function") {
		if (v.type === Fragment) return html(props.children);
		return html((v.type as (p: unknown) => unknown)(props));
	}
	const attrs = Object.entries(props)
		.filter(
			([k, val]) =>
				k !== "children" &&
				!k.startsWith("on") &&
				val !== undefined &&
				val !== false,
		)
		.map(([k, val]) =>
			k === "style"
				? ` style="${Object.entries(val as object)
						.map(([a, b]) => `${a}:${b}`)
						.join(";")}"`
				: val === true
					? ` ${k === "class" ? "class" : k}`
					: ` ${k}="${escapeHtml(String(val))}"`,
		)
		.join("");
	const tag = v.type as string;
	return VOID.has(tag)
		? `<${tag}${attrs}>`
		: `<${tag}${attrs}>${html(props.children)}</${tag}>`;
}

function render(markdown: string, context?: MarkupContext): string {
	const { tree } = parseBody(markdown);
	const state = createState(tree, { origin: ORIGIN, ...context });
	return html([renderNode(tree, state), <Footnotes state={state} />]);
}

describe("blocks", () => {
	test("paragraphs, emphasis, code", () => {
		expect(render("Hi *there* **you** ~~gone~~ `x < y`")).toBe(
			"<p>Hi <em>there</em> <strong>you</strong> <del>gone</del> <code>x &lt; y</code></p>",
		);
	});

	test("raw HTML is shown as text", () => {
		const out = render("a <b>bold</b> <script>x()</script>");
		expect(out).toContain("&lt;b&gt;bold&lt;/b&gt;");
		expect(out).not.toContain("<script");
	});

	test("headings have anchors, starting at h2", () => {
		const out = render("# Top\n\n### Build steps");
		expect(out).toContain('<h2 id="top">Top<a class="wiki-anchor" href="#top"');
		expect(out).toContain('<h3 id="build-steps">');
	});

	test("code blocks", () => {
		expect(render("```ts\nlet a = 1 < 2;\n```")).toBe(
			'<pre class="wiki-code"><code class="language-ts">let a = 1 &lt; 2;</code></pre>',
		);
		expect(render('```a"b\nx\n```')).not.toContain("language-");
	});

	test("lists, tight and task", () => {
		expect(render("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
		expect(render("3. a\n4. b")).toContain('<ol start="3">');
		expect(render("- a\n\n- b")).toContain("<li><p>a</p></li>");
		const task = render("- [x] done\n- [ ] todo");
		expect(task).toContain('class="wiki-task"');
		expect(task).toContain("disabled");
	});

	test("quote, rule, break", () => {
		expect(render("> q\n\n---\n\na\\\nb")).toBe(
			"<blockquote><p>q</p></blockquote><hr><p>a<br>b</p>",
		);
	});

	test("tables with alignment", () => {
		const out = render("| a | b |\n|:--|--:|\n| 1 | 2 |");
		expect(out).toContain('<th style="textAlign:left">a</th>');
		expect(out).toContain('<td style="textAlign:right">2</td>');
		expect(out).toContain("<thead>");
	});

	test("line breaks only when asked for", () => {
		expect(render("a\nb")).toBe("<p>a\nb</p>");
		expect(render("a\nb", { preserveLineBreaks: true })).toBe("<p>a<br>b</p>");
	});
});

describe("links", () => {
	test("external links", () => {
		expect(render("[x](https://example.org/a)")).toBe(
			'<p><a href="https://example.org/a" target="_blank" rel="noopener noreferrer nofollow">x</a></p>',
		);
	});

	test("invalid links are plain text", () => {
		const out = render("[x](javascript:alert(1)) and [y](data:text/html,a)");
		expect(out).toBe("<p>x and y</p>");
	});

	test("internal links", () => {
		const out = render(
			"[p](/players/3) [m](/?dim=overworld&x=1&z=2) [w](/wiki/Spawn#top)",
		);
		expect(out).toContain('<a href="/players/3" class="wiki-link">p</a>');
		expect(out).toContain(
			'<a href="/?dim=overworld&amp;x=1&amp;z=2" class="wiki-link">m</a>',
		);
		expect(out).toContain('<a href="/wiki/Spawn#top" class="wiki-link">w</a>');
		expect(out).not.toContain("_blank");
	});

	test("wiki links, existing and missing", () => {
		const ctx = { pageExists: (slug: string) => slug !== "Nope" };
		expect(render("[[Spawn|home]] [[Nope]]", ctx)).toBe(
			'<p><a href="/wiki/Spawn" class="wiki-link">home</a> <a href="/wiki/Nope" class="wiki-link wiki-missing" title="This page doesn\'t exist yet">Nope</a></p>',
		);
		expect(render("[x](/wiki/Nope)", ctx)).toContain("wiki-missing");
		expect(render("[[Nope]]")).not.toContain("wiki-missing");
	});

	test("same-page links", () => {
		expect(render("## A b\n\n[[#A b]]")).toContain(
			'<a href="#a-b" class="wiki-link">A b</a>',
		);
	});

	test("reference links", () => {
		const out = render("[x][r] [y][missing]\n\n[r]: /wiki/Foo");
		expect(out).toContain('<a href="/wiki/Foo" class="wiki-link">x</a>');
		expect(out).not.toContain('<a href="missing');
	});
});

describe("images", () => {
	test("a picture on its own is a figure, its title the caption", () => {
		expect(render("![Spawn](/files/img/spawn.png)")).toBe(
			'<figure class="wiki-figure align-none"><img class="wiki-figure-image" src="/files/img/spawn.png" alt="Spawn" loading="lazy"></figure>',
		);
		expect(
			render(
				'![Spawn](/files/img/spawn.png "The plaza"){width=300 align=right}',
			),
		).toBe(
			'<figure class="wiki-figure align-right" style="width:300px"><img class="wiki-figure-image" src="/files/img/spawn.png" alt="Spawn" loading="lazy"><figcaption>The plaza</figcaption></figure>',
		);
	});

	test("a picture in a sentence stays in it, sized", () => {
		expect(render("See ![a](/files/a.png){width=50%} here")).toBe(
			'<p>See <img class="wiki-image" src="/files/a.png" alt="a" loading="lazy" style="width:50%"> here</p>',
		);
	});

	test("options that aren't known stay text", () => {
		expect(render("![a](/files/a.png){height=3}")).toBe(
			'<p><img class="wiki-image" src="/files/a.png" alt="a" loading="lazy">{height=3}</p>',
		);
	});

	test("anything else becomes its alt text", () => {
		for (const src of [
			"https://example.org/a.png",
			"/api/me",
			"data:image/png;base64,AA",
			"/files/",
		]) {
			expect(render(`![Alt text](${src})`)).toBe("<p>Alt text</p>");
		}
	});
});

describe("footnotes", () => {
	test("numbered by first reference, listed at the end with back links", () => {
		const out = render(
			"A[^b] and B[^a] and again[^b]\n\n[^a]: Note a\n\n[^b]: Note b\n",
		);
		expect(out).toContain(
			'<sup class="wiki-footnote-ref"><a id="fnref-1" href="#fn-1">1</a></sup>',
		);
		expect(out).toContain('<a id="fnref-2" href="#fn-2">2</a>');
		expect(out).toContain('<a id="fnref-1-2" href="#fn-1">1</a>');
		expect(out.indexOf("Note b")).toBeLessThan(out.indexOf("Note a"));
		expect(out).toContain('<li id="fn-1"><p>Note b');
		expect(out).toContain('href="#fnref-1-2"');
		expect(out.endsWith("</ol></section>")).toBe(true);
	});

	test("ids take the prefix", () => {
		const out = render("A[^1]\n\n[^1]: n", { idPrefix: "p-" });
		expect(out).toContain('id="p-fnref-1"');
		expect(out).toContain('id="p-fn-1"');
	});

	test("an undefined reference is plain text and there is no list without footnotes", () => {
		const out = render("A[^nope]");
		expect(out).not.toContain("footnotes");
		expect(render("plain")).not.toContain("footnotes");
	});
});

describe("directives", () => {
	test("note and warning", () => {
		const note = render(":::note\nInside *this*\n:::");
		expect(note).toContain('class="wiki-callout wiki-callout-note"');
		expect(note).toContain(">Note</div>");
		expect(note).toContain("<p>Inside <em>this</em></p>");
		const warn = render(":::warning[Careful]\nx\n:::");
		expect(warn).toContain("wiki-callout-warning");
		expect(warn).toContain(">Careful</div>");
	});

	test("spoiler is collapsed with a summary", () => {
		const out = render(':::spoiler{title="The end"}\nHe dies.\n:::');
		expect(out).toContain("<details");
		expect(out).not.toContain("open");
		expect(out).toContain("<summary>The end</summary>");
		expect(out).toContain("He dies.");
	});

	test("unknown directives render their content; editors get a warning", () => {
		const text = "A :nope[label] b\n\n::gone{x=1}\n\n:::box\nInside\n:::";
		const plain = render(text);
		expect(plain).toContain("A label b");
		expect(plain).toContain("<p>Inside</p>");
		expect(plain).not.toContain("Unknown directive");
		const editor = render(text, { editorMode: true });
		expect(editor).toContain("Unknown directive :nope");
		expect(editor).toContain("Unknown directive :gone");
		expect(editor).toContain("Unknown directive :box");
		expect(editor).toContain("<p>Inside</p>");
	});

	test("a bare text directive keeps its text, such as a time of day", () => {
		expect(render("see :smile")).toBe("<p>see :smile</p>");
	});

	test("wrong form falls back", () => {
		const out = render("::note", { editorMode: true });
		expect(out).toContain(
			"doesn&#39;t take the leaf form".replace("&#39;", "'"),
		);
		expect(render("x :note[y]")).toBe("<p>x y</p>");
	});

	test("registered directives get the node and context", () => {
		registerDirective({
			name: "echo",
			title: "Echo",
			description: "Shows the value it is given.",
			category: "Text",
			attributes: [{ name: "v", description: "The value." }],
			example: "::echo{v=1}",
			forms: ["leaf", "text"],
			render: (node, ctx) => (
				<span class="echo">
					{String(node.attributes?.v)}
					{ctx.editorMode ? "!" : ""}
				</span>
			),
		});
		expect(render("::echo{v=7}")).toBe('<span class="echo">7</span>');
		expect(render(":ECHO[x]{v=8}", { editorMode: true })).toBe(
			'<p><span class="echo">8!</span></p>',
		);
	});
});
