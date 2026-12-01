import { describe, expect, test } from "bun:test";
import {
	nicknameError,
	parseColor,
	parseQuickText,
	quickTextPlain,
} from "./quicktext";

describe("QuickText colours", () => {
	test("plain text is one run without colour", () => {
		expect(parseQuickText("Steve")).toEqual([{ text: "Steve", color: null }]);
	});

	test("named and hex colours, closed by name, by </> or not at all", () => {
		expect(parseQuickText("<red>Re</red>d")).toEqual([
			{ text: "Re", color: "#ff5555" },
			{ text: "d", color: null },
		]);
		expect(parseQuickText("<color #00FF00>G</>x")).toEqual([
			{ text: "G", color: "#00ff00" },
			{ text: "x", color: null },
		]);
		expect(parseQuickText("<c gold>Au")).toEqual([
			{ text: "Au", color: "#ffaa00" },
		]);
		expect(parseQuickText("<c value:'#abc'>a</c>")).toEqual([
			{ text: "a", color: "#aabbcc" },
		]);
		expect(parseQuickText("<red><blue>b</blue>r</*>n")).toEqual([
			{ text: "b", color: "#5555ff" },
			{ text: "r", color: "#ff5555" },
			{ text: "n", color: null },
		]);
	});

	test("other tags and broken ones stay text; \\< is a plain <", () => {
		expect(quickTextPlain("<bold>x</bold>")).toBe("<bold>x</bold>");
		expect(quickTextPlain("<color nope>x")).toBe("<color nope>x");
		expect(quickTextPlain("\\<red>x")).toBe("<red>x");
		expect(quickTextPlain("a < b")).toBe("a < b");
	});

	test("a gradient goes from its first colour to its last over the characters", () => {
		const runs = parseQuickText("<gradient #ff0000 #0000ff>abc</gradient>");
		expect(runs.map((r) => r.text).join("")).toBe("abc");
		expect(runs[0]?.color).toBe("#ff0000");
		expect(runs.at(-1)?.color).toBe("#0000ff");
		expect(runs).toHaveLength(3);
	});

	test("hard gradients step; rainbows go round; a colour inside a gradient wins", () => {
		const hard = parseQuickText("<hgr red blue>abcd");
		expect(hard.map((r) => r.color)).toEqual(["#ff5555", "#5555ff"]);
		expect(
			parseQuickText("<gr type:hard red blue>ab").map((r) => r.color),
		).toEqual(["#ff5555", "#5555ff"]);
		const rainbow = parseQuickText("<rainbow>abcdef");
		expect(new Set(rainbow.map((r) => r.color)).size).toBe(6);
		const inner = parseQuickText("<gr red blue>a<green>b</green>c</gr>");
		expect(inner[1]).toEqual({ text: "b", color: "#55ff55" });
	});

	test("an emoji is one character of a gradient", () => {
		const runs = parseQuickText("<gr red blue>👨‍👩‍👧x</gr>");
		expect(runs[0]?.text).toBe("👨‍👩‍👧");
		expect(runs).toHaveLength(2);
	});

	test("colours by name or hex", () => {
		expect(parseColor("DARK_AQUA")).toBe("#00aaaa");
		expect(parseColor("#F0a")).toBe("#ff00aa");
		expect(parseColor("pink")).toBeNull();
	});

	test("nicknames must show some text, not too much", () => {
		expect(nicknameError("<rainbow>Steve ✨")).toBeNull();
		expect(nicknameError("<red></red>")).not.toBeNull();
		expect(nicknameError("x".repeat(49))).not.toBeNull();
		expect(nicknameError("a\nb")).not.toBeNull();
	});
});
