import { describe, expect, test } from "bun:test";
import {
	isWikiUrl,
	pageHref,
	parseWikiRoute,
	playerHref,
	specialHref,
	tagFilter,
} from "./route";

describe("parseWikiRoute", () => {
	test("the home page", () => {
		expect(parseWikiRoute("/wiki", "")).toEqual({ kind: "home" });
		expect(parseWikiRoute("/wiki/", "")).toEqual({ kind: "home" });
	});

	test("paths outside the wiki", () => {
		expect(parseWikiRoute("/wikipedia", "")).toBeNull();
		expect(parseWikiRoute("/", "")).toBeNull();
	});

	test("a player, and a player's page with the UUID that keeps it theirs", () => {
		expect(parseWikiRoute("/players/3", "")).toEqual({
			kind: "player",
			key: "3",
		});
		expect(
			parseWikiRoute(
				"/wiki/Player:Omil",
				"?uuid=91ceb56f-4c48-4e21-b865-2b07d316950d",
			),
		).toMatchObject({
			kind: "page",
			slug: "Player:Omil",
			uuid: "91ceb56f-4c48-4e21-b865-2b07d316950d",
		});
		expect(playerHref({ name: "Omil", uuid: "u-1" }, "edit")).toBe(
			"/wiki/Player:Omil/edit?uuid=u-1",
		);
	});

	test("a page, in its three views", () => {
		expect(parseWikiRoute("/wiki/Iron_farm", "")).toEqual({
			kind: "page",
			slug: "Iron_farm",
			view: "view",
			oldid: null,
			diff: null,
			uuid: null,
		});
		expect(parseWikiRoute("/wiki/Iron_farm/edit", "")).toMatchObject({
			kind: "page",
			view: "edit",
		});
		expect(parseWikiRoute("/wiki/Iron_farm/history", "")).toMatchObject({
			kind: "page",
			view: "history",
		});
	});

	test("the slug is decoded and kept as written (lookup is done by the server)", () => {
		expect(parseWikiRoute("/wiki/Iron%20farm/edit", "")).toMatchObject({
			slug: "Iron farm",
			view: "edit",
		});
		expect(parseWikiRoute("/wiki/%C3%85ngstr%C3%B6m", "")).toMatchObject({
			slug: "Ångström",
		});
	});

	test("old revisions and comparisons come from the query", () => {
		expect(parseWikiRoute("/wiki/Iron_farm", "?oldid=12")).toMatchObject({
			oldid: 12,
		});
		expect(parseWikiRoute("/wiki/Iron_farm", "?oldid=0")).toMatchObject({
			oldid: null,
		});
		expect(
			parseWikiRoute("/wiki/Iron_farm/history", "?diff=9,3"),
		).toMatchObject({ diff: [3, 9] });
		expect(
			parseWikiRoute("/wiki/Iron_farm/history", "?diff=4,4"),
		).toMatchObject({ diff: null });
		expect(parseWikiRoute("/wiki/Iron_farm/history", "?diff=x")).toMatchObject({
			diff: null,
		});
	});

	test("special pages", () => {
		expect(parseWikiRoute("/wiki/Special:AllPages", "")).toEqual({
			kind: "special",
			name: "AllPages",
			tag: null,
			query: "",
		});
		expect(parseWikiRoute("/wiki/special:recentchanges", "")).toMatchObject({
			name: "RecentChanges",
		});
		expect(parseWikiRoute("/wiki/Special:Tags/red%20stone", "")).toEqual({
			kind: "special",
			name: "Tags",
			tag: "red stone",
			query: "",
		});
		expect(parseWikiRoute("/wiki/Special:Search", "?q=iron+farm")).toEqual({
			kind: "special",
			name: "Search",
			tag: null,
			query: "iron farm",
		});
	});

	test("unknown addresses", () => {
		expect(parseWikiRoute("/wiki/Special:Nope", "")).toEqual({
			kind: "unknown",
		});
		expect(parseWikiRoute("/wiki/Special:AllPages/x", "")).toEqual({
			kind: "unknown",
		});
		expect(parseWikiRoute("/wiki/Iron_farm/delete", "")).toEqual({
			kind: "unknown",
		});
		expect(parseWikiRoute("/wiki/a/b/c", "")).toEqual({ kind: "unknown" });
		expect(parseWikiRoute("/wiki/%E0%A4%A", "")).toEqual({ kind: "unknown" });
	});
});

describe("links", () => {
	test("pageHref builds the addresses parseWikiRoute reads", () => {
		const href = pageHref("Iron farm", "history", { diff: [2, 7] });
		expect(href).toBe("/wiki/Iron%20farm/history?diff=2%2C7");
		expect(parseWikiRoute(...splitHref(href))).toMatchObject({
			slug: "Iron farm",
			view: "history",
			diff: [2, 7],
		});
		expect(pageHref("Iron_farm", "view", { oldid: 5 })).toBe(
			"/wiki/Iron_farm?oldid=5",
		);
		expect(pageHref("Iron_farm", "edit")).toBe("/wiki/Iron_farm/edit");
	});

	test("the colon of a special page stays readable", () => {
		expect(specialHref("Tags", { tag: "a b" })).toBe(
			"/wiki/Special:Tags/a%20b",
		);
		expect(specialHref("Search", { query: "x y" })).toBe(
			"/wiki/Special:Search?q=x+y",
		);
		expect(specialHref("AllPages")).toBe("/wiki/Special:AllPages");
	});

	test("isWikiUrl", () => {
		expect(isWikiUrl("/wiki")).toBe(true);
		expect(isWikiUrl("/wiki/Iron_farm#x")).toBe(true);
		expect(isWikiUrl("/wiki?x=1")).toBe(true);
		expect(isWikiUrl("/wikipedia")).toBe(false);
		expect(isWikiUrl("/players/1")).toBe(true);
		expect(isWikiUrl("/players")).toBe(false);
		expect(isWikiUrl("https://example.com/wiki")).toBe(false);
	});

	test("tagFilter quotes values with spaces", () => {
		expect(tagFilter("redstone")).toBe("tags:redstone");
		expect(tagFilter("red stone")).toBe('tags:"red stone"');
		expect(tagFilter('a"b c')).toBe('tags:"ab c"');
	});
});

function splitHref(href: string): [string, string] {
	const q = href.indexOf("?");
	return q < 0 ? [href, ""] : [href.slice(0, q), href.slice(q)];
}
