import { describe, expect, test } from "bun:test";
import { parseBody } from "@blockmap/shared/wiki";
import {
	bold,
	containerBlock,
	continueList,
	diffEdit,
	heading,
	image,
	indentList,
	insertBlock,
	italic,
	link,
	prefixLines,
	type Sel,
	selectedText,
	TABLE_TEMPLATE,
	table,
	wikiLink,
} from "./toolbar";

/** A text with the selection marked by `[` and `]` (or the caret by `|`). */
function at(marked: string): Sel {
	const start = marked.indexOf("[");
	const withStart = marked.replace("[", "");
	const end = withStart.indexOf("]");
	if (start === -1) {
		const caret = marked.indexOf("|");
		return { text: marked.replace("|", ""), start: caret, end: caret };
	}
	const text = withStart.replace("]", "");
	return { text, start, end };
}

/** The text with the selection marked, as `at` reads it. */
function show(s: Sel): string {
	return `${s.text.slice(0, s.start)}[${s.text.slice(s.start, s.end)}]${s.text.slice(s.end)}`;
}

describe("diffEdit", () => {
	test("the smallest change between two texts", () => {
		expect(diffEdit("Hello world", "Hello big world")).toEqual({
			from: 6,
			to: 6,
			insert: "big ",
		});
		expect(diffEdit("abcdef", "abXdef")).toEqual({
			from: 2,
			to: 3,
			insert: "X",
		});
		expect(diffEdit("abc", "ac")).toEqual({ from: 1, to: 2, insert: "" });
		expect(diffEdit("same", "same")).toBeNull();
	});

	test("applying the edit gives the new text", () => {
		const pairs: [string, string][] = [
			["", "new"],
			["old text", ""],
			["**bold**", "bold"],
			["a\nb\nc", "a\nX\nc"],
			["aaa", "aaaa"],
		];
		for (const [before, after] of pairs) {
			const e = diffEdit(before, after);
			expect(
				e === null
					? before
					: before.slice(0, e.from) + e.insert + before.slice(e.to),
			).toBe(after);
		}
	});
});

describe("bold and italic", () => {
	test("wrap the selection", () => {
		expect(show(bold(at("say [hello] now")))).toBe("say **[hello]** now");
		expect(show(italic(at("say [hello] now")))).toBe("say *[hello]* now");
	});

	test("without a selection, insert a placeholder and select it", () => {
		expect(show(bold(at("say |now")))).toBe("say **[bold text]**now");
	});

	test("again around the same text takes the marks away", () => {
		expect(show(bold(at("say **[hello]** now")))).toBe("say [hello] now");
	});
});

describe("link", () => {
	test("the selection becomes the text, and the address is selected", () => {
		const s = link(at("see [Spawn Plaza] here"));
		expect(s.text).toBe("see [Spawn Plaza](https://) here");
		expect(selectedText(s)).toBe("https://");
	});

	test("without a selection, the text is a placeholder to type over", () => {
		const s = link(at("see |here"));
		expect(s.text).toBe("see [link text](https://)here");
		expect(selectedText(s)).toBe("link text");
	});
});

describe("wikiLink", () => {
	test("a plain link, with the caret after it", () => {
		const s = wikiLink(at("visit |the keep"), "Frostwatch Keep");
		expect(s.text).toBe("visit [[Frostwatch Keep]]the keep");
		expect(s.start).toBe(s.end);
		expect(s.start).toBe("visit [[Frostwatch Keep]]".length);
	});

	test("the selection becomes the label", () => {
		expect(s2("visit [the keep] now")).toBe(
			"visit [[Frostwatch Keep|the keep]] now",
		);
		expect(s2("visit [Frostwatch Keep] now")).toBe(
			"visit [[Frostwatch Keep]] now",
		);
	});

	test("a label with brackets or a bar is not used", () => {
		expect(wikiLink(at("x [a|b] y"), "Keep").text).toBe("x [[Keep]] y");
	});

	function s2(marked: string) {
		return wikiLink(at(marked), "Frostwatch Keep").text;
	}
});

describe("image", () => {
	test("goes in at the caret, after the text before it", () => {
		const s = image(at("before |after"), "/files/a/b.png", "A [plaza]");
		expect(s.text).toBe("before ![A plaza](/files/a/b.png)after");
		expect(s.start).toBe(s.end);
	});

	test("a selection is kept, and the picture goes in before it", () => {
		const s = image(at("before [x] after"), "/files/a/b.png", "A");
		expect(s.text).toBe("before ![A](/files/a/b.png)x after");
	});
});

describe("prefixLines", () => {
	test("a list: every selected line gets the mark", () => {
		const s = prefixLines(at("one\n[two\nthree]\nfour"), "- ");
		expect(s.text).toBe("one\n- two\n- three\nfour");
		expect(selectedText(s)).toBe("- two\n- three");
	});

	test("the same lines again take the mark away", () => {
		expect(prefixLines(at("- one\n[- two]"), "- ").text).toBe("- one\ntwo");
	});

	test("a quote on the caret's line", () => {
		expect(prefixLines(at("text |here"), "> ").text).toBe("> text here");
	});

	test("the first line of a text", () => {
		expect(prefixLines(at("|first\nsecond"), "> ").text).toBe(
			"> first\nsecond",
		);
	});
});

describe("heading", () => {
	test("text, then level two, then level three, then text", () => {
		let s = heading({ text: "Some title", start: 0, end: 0 });
		expect(s.text).toBe("## Some title");
		s = heading(s);
		expect(s.text).toBe("### Some title");
		s = heading(s);
		expect(s.text).toBe("Some title");
	});

	test("only the caret's line changes", () => {
		const s = heading({ text: "a\nb\nc", start: 2, end: 2 });
		expect(s.text).toBe("a\n## b\nc");
	});
});

describe("insertBlock and blocks", () => {
	test("a block gets a blank line before and after it, where there is text", () => {
		const s = insertBlock(at("Intro|\nOutro"), "::map");
		expect(s.text).toBe("Intro\n\n::map\n\nOutro");
	});

	test("no blank line at the start of a text", () => {
		expect(insertBlock(at("|"), "::map").text).toBe("::map");
	});

	test("a table goes in before a selection, which is kept", () => {
		const kept = table(at("Text [kept]"));
		expect(kept.text).toBe(`Text\n\n${TABLE_TEMPLATE}\n\nkept`);
		expect(selectedText(kept)).toBe("Column");
	});

	test("a table at the caret, with its first heading selected", () => {
		const s = table(at("Text\n|"));
		expect(s.text).toBe(
			"Text\n\n| Column | Column |\n| --- | --- |\n| Cell | Cell |",
		);
		expect(selectedText(s)).toBe("Column");
	});

	test("a container around the selection", () => {
		const s = containerBlock(
			at("Some [secret]\n\nfact"),
			":::note",
			"Note this",
		);
		expect(s.text).toBe("Some\n\n:::note\nsecret\n:::\n\nfact");
		expect(selectedText(s)).toBe("");
	});

	test("a container without a selection holds its placeholder, selected", () => {
		const s = containerBlock(at("|"), ":::warning[Careful]", "Wait first.");
		expect(s.text).toBe(":::warning[Careful]\nWait first.\n:::");
		expect(selectedText(s)).toBe("Wait first.");
	});

	test("a container reads back as a directive with its label", () => {
		const s = containerBlock(
			at("|"),
			":::note[Remember]",
			"Anyone can read this.",
		);
		const node = parseBody(s.text).tree.children[0];
		expect(node?.type).toBe("containerDirective");
		expect(node?.type === "containerDirective" && node.name).toBe("note");
	});
});

describe("lists as you type", () => {
	const at = (text: string, caret = text.length) => ({
		text,
		start: caret,
		end: caret,
	});

	test("Enter starts the next item the same way", () => {
		expect(continueList(at("- one"))?.text).toBe("- one\n- ");
		expect(continueList(at("  * two"))?.text).toBe("  * two\n  * ");
		expect(continueList(at("3. three"))?.text).toBe("3. three\n4. ");
		expect(continueList(at("- [x] done"))?.text).toBe("- [x] done\n- [ ] ");
		expect(continueList(at("> quoted"))?.text).toBe("> quoted\n> ");
		const next = continueList(at("- one"));
		expect(next?.start).toBe(next?.text.length);
	});

	test("Enter on an empty item ends the list", () => {
		expect(continueList(at("- one\n- "))?.text).toBe("- one\n");
	});

	test("outside a list, or before the mark, Enter is a plain new line", () => {
		expect(continueList(at("plain text"))).toBeNull();
		expect(continueList(at("- one", 1))).toBeNull();
		expect(continueList({ text: "- one", start: 2, end: 4 })).toBeNull();
	});

	test("Tab moves an item in and Shift+Tab out; elsewhere Tab is left alone", () => {
		expect(indentList(at("- one"), false)?.text).toBe("  - one");
		expect(indentList(at("  - one"), true)?.text).toBe("- one");
		expect(indentList(at("text"), false)).toBeNull();
	});
});
