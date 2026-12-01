import { afterAll, beforeAll, describe, expect, test } from "bun:test";

type Router = typeof import("./router");
let r: Router;

beforeAll(async () => {
	(globalThis as { location?: unknown }).location = new URL(
		"http://map.test/v2/",
	);
	r = await import("./router");
});

afterAll(() => {
	(globalThis as { location?: unknown }).location = undefined;
});

describe("screenOf", () => {
	test("the map, the wiki, a player's page and the pages over the map", () => {
		expect(r.screenOf("/")).toBe("map");
		expect(r.screenOf("/v2")).toBe("map");
		expect(r.screenOf("/v2/")).toBe("map");
		expect(r.screenOf("/wiki")).toBe("wiki");
		expect(r.screenOf("/wiki/Iron_farm/edit")).toBe("wiki");
		expect(r.screenOf("/players")).toBe("players");
		expect(r.screenOf("/players/3")).toBe("wiki");
		expect(r.screenOf("/settings")).toBe("settings");
		expect(r.screenOf("/stats/")).toBe("stats");
		expect(r.screenOf("/manage")).toBe("manage");
		expect(r.screenOf("/privacy")).toBe("privacy");
	});

	test("everything else is a page load", () => {
		for (const path of [
			"/files/",
			"/files/Wiki/a.png",
			"/api/me",
			"/auth/discord",
			"/s/abc",
			"/invite/x",
			"/wikipedia",
			"/players/3/extra",
		])
			expect(r.screenOf(path)).toBeNull();
	});
});

describe("isAppUrl", () => {
	test("same site only", () => {
		expect(r.isAppUrl("/wiki/A")).toBe(true);
		expect(r.isAppUrl("http://map.test/settings")).toBe(true);
		expect(r.isAppUrl("http://other.test/settings")).toBe(false);
		expect(r.isAppUrl("/files/")).toBe(false);
	});
});

describe("mapTarget", () => {
	test("a bare link goes back to where the map was", () => {
		expect(r.mapTarget("/", "", "", "/v2/?dim=nether&x=5")).toBe(
			"/v2/?dim=nether&x=5",
		);
		expect(r.mapTarget("/v2/", "", "", "/v2/?dim=nether&x=5")).toBe(
			"/v2/?dim=nether&x=5",
		);
		expect(r.mapTarget("/", "", "", null)).toBe("/v2/");
	});

	test("a link that names a place goes there", () => {
		expect(r.mapTarget("/v2/", "?dim=end&x=1&z=2", "", "/v2/?dim=nether")).toBe(
			"/v2/?dim=end&x=1&z=2",
		);
	});

	test("an old link at / is upgraded as the server does", () => {
		const target = r.mapTarget("/", "?x=10&z=20&zoom=3", "", null);
		expect(target).toStartWith("/v2/?");
		expect(target).toContain("x=10");
	});
});

describe("followableHref", () => {
	const anchor = (href: string, extra: Record<string, string> = {}) => ({
		href: new URL(href, "http://map.test/").href,
		target: extra.target ?? "",
		hasAttribute: (n: string) => n in extra,
	});
	const click = {
		defaultPrevented: false,
		button: 0,
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
	};

	test("a plain click on a link to a screen is followed here", () => {
		expect(r.followableHref(anchor("/wiki/Spawn#x"), click)).toBe(
			"/wiki/Spawn#x",
		);
		expect(r.followableHref(anchor("/stats"), click)).toBe("/stats");
	});

	test("new tabs, other buttons, downloads and other pages are left to the browser", () => {
		expect(
			r.followableHref(anchor("/stats"), { ...click, ctrlKey: true }),
		).toBeNull();
		expect(
			r.followableHref(anchor("/stats"), { ...click, button: 1 }),
		).toBeNull();
		expect(
			r.followableHref(anchor("/stats", { target: "_blank" }), click),
		).toBeNull();
		expect(
			r.followableHref(anchor("/stats", { download: "" }), click),
		).toBeNull();
		expect(r.followableHref(anchor("/files/"), click)).toBeNull();
		expect(r.followableHref(anchor("https://x.test/wiki"), click)).toBeNull();
		expect(
			r.followableHref(anchor("/stats"), { ...click, defaultPrevented: true }),
		).toBeNull();
	});
});
