import { describe, expect, test } from "bun:test";
import {
	classifyLink,
	isLibraryImage,
	libraryImageSrc,
	targetHref,
} from "./links";

const ORIGIN = "https://map.example.com";
const c = (href: string) => classifyLink(href, ORIGIN);

describe("wiki links", () => {
	test("relative", () => {
		expect(c("/wiki/Iron_farm")).toEqual({
			kind: "wiki",
			slug: "Iron_farm",
			section: null,
		});
		expect(c("/wiki/Iron_farm#Build%20steps")).toEqual({
			kind: "wiki",
			slug: "Iron_farm",
			section: "Build steps",
		});
		expect(c("/wiki/Iron_farm/")).toEqual({
			kind: "wiki",
			slug: "Iron_farm",
			section: null,
		});
	});

	test("same-origin absolute", () => {
		expect(c("https://map.example.com/wiki/Spawn#top")).toEqual({
			kind: "wiki",
			slug: "Spawn",
			section: "top",
		});
	});

	test("percent-decoded and normalized like the parser", () => {
		expect(c("/wiki/Caf%C3%A9_x#Sec%20one")).toEqual({
			kind: "wiki",
			slug: "Café_x",
			section: "Sec one",
		});
		expect(c("/wiki/iron%20farm")).toEqual({
			kind: "wiki",
			slug: "Iron_farm",
			section: null,
		});
	});

	test("query is ignored, empty fragment is no section", () => {
		expect(c("/wiki/A?x=1#")).toEqual({
			kind: "wiki",
			slug: "A",
			section: null,
		});
	});

	test("bad escapes are invalid", () => {
		expect(c("/wiki/Bad%E0%A4%A")).toEqual({ kind: "invalid" });
		expect(c("/wiki/A#%E0%A4%A")).toEqual({ kind: "invalid" });
	});

	test("same-page section", () => {
		expect(c("#Build%20steps")).toEqual({
			kind: "wiki",
			slug: "",
			section: "Build steps",
		});
		expect(c("#")).toEqual({ kind: "invalid" });
	});

	test("home, editor, history and special pages are app paths", () => {
		expect(c("/wiki")).toEqual({ kind: "app", path: "/wiki" });
		expect(c("/wiki/")).toEqual({ kind: "app", path: "/wiki/" });
		expect(c("/wiki/Spawn/edit")).toEqual({
			kind: "app",
			path: "/wiki/Spawn/edit",
		});
		expect(c("/wiki/Spawn/history")).toEqual({
			kind: "app",
			path: "/wiki/Spawn/history",
		});
		expect(c("/wiki/Special:AllPages")).toEqual({
			kind: "app",
			path: "/wiki/Special:AllPages",
		});
		expect(c("/wiki/special:tags?x=1")).toEqual({
			kind: "app",
			path: "/wiki/special:tags?x=1",
		});
	});
});

describe("map links", () => {
	test("query on the root", () => {
		expect(c("/?dim=overworld&x=10&z=-20&feature=5")).toEqual({
			kind: "map",
			url: "/?dim=overworld&x=10&z=-20&feature=5",
		});
		expect(c("https://map.example.com/?dim=nether&x=1&z=2")).toEqual({
			kind: "map",
			url: "/?dim=nether&x=1&z=2",
		});
	});

	test("the viewer path", () => {
		expect(c("/v2/?dim=overworld&x=1&z=2&zoom=-2")).toEqual({
			kind: "map",
			url: "/v2/?dim=overworld&x=1&z=2&zoom=-2",
		});
		expect(c("/v2")).toEqual({ kind: "map", url: "/v2" });
		expect(c("/")).toEqual({ kind: "map", url: "/" });
	});

	test("short links", () => {
		expect(c("/s/aB3dE9x")).toEqual({ kind: "map", url: "/s/aB3dE9x" });
		expect(c("/s/aB3dE9x/")).toEqual({ kind: "map", url: "/s/aB3dE9x/" });
		expect(c("/s/not-a-code")).toEqual({ kind: "app", path: "/s/not-a-code" });
		expect(c("/s/")).toEqual({ kind: "app", path: "/s/" });
	});
});

describe("app links", () => {
	test("other same-origin paths", () => {
		expect(c("/players/12")).toEqual({ kind: "app", path: "/players/12" });
		expect(c("/files/voxy/world.zip")).toEqual({
			kind: "app",
			path: "/files/voxy/world.zip",
		});
		expect(c("https://map.example.com/settings?tab=x#y")).toEqual({
			kind: "app",
			path: "/settings?tab=x#y",
		});
	});

	test("dot segments cannot reach out of a prefix", () => {
		expect(c("/wiki/../players/1")).toEqual({
			kind: "app",
			path: "/players/1",
		});
	});
});

describe("external and invalid", () => {
	test("external http(s)", () => {
		expect(c("https://example.org/wiki/Zed")).toEqual({
			kind: "external",
			href: "https://example.org/wiki/Zed",
		});
		expect(c("http://map.example.com/wiki/A")).toEqual({
			kind: "external",
			href: "http://map.example.com/wiki/A",
		});
		expect(c("//evil.example/x")).toEqual({
			kind: "external",
			href: "https://evil.example/x",
		});
		expect(c("/\\evil.example/x")).toEqual({
			kind: "external",
			href: "https://evil.example/x",
		});
		expect(c("https://map.example.com:8443/wiki/A").kind).toBe("external");
	});

	test("dangerous and unknown schemes", () => {
		for (const href of [
			"javascript:alert(1)",
			"JaVaScRiPt:alert(1)",
			" javascript:alert(1)",
			"java\nscript:alert(1)",
			"data:text/html,<b>x</b>",
			"vbscript:x",
			"mailto:a@b.c",
			"file:///etc/passwd",
			"blob:https://map.example.com/x",
			"ftp://example.org/x",
		]) {
			expect(c(href)).toEqual({ kind: "invalid" });
		}
	});

	test("empty, relative without a slash, and junk", () => {
		for (const href of [
			"",
			"   ",
			"foo",
			"www.example.org",
			"http://",
			"?x=1",
		]) {
			expect(c(href)).toEqual({ kind: "invalid" });
		}
	});

	test("a bad origin classifies nothing", () => {
		expect(classifyLink("/wiki/A", "not a url")).toEqual({ kind: "invalid" });
	});
});

describe("targetHref", () => {
	test("round trips", () => {
		expect(
			targetHref({ kind: "wiki", slug: "Café_x", section: "Sec one" }),
		).toBe("/wiki/Caf%C3%A9_x#Sec%20one");
		expect(targetHref({ kind: "wiki", slug: "", section: "top" })).toBe("#top");
		expect(targetHref({ kind: "map", url: "/?x=1" })).toBe("/?x=1");
		expect(targetHref({ kind: "app", path: "/players/1" })).toBe("/players/1");
		const target = c("/wiki/Caf%C3%A9_x#Sec%20one");
		if (target.kind !== "wiki") throw new Error("expected wiki");
		expect(c(targetHref(target))).toEqual(target);
	});
});

describe("isLibraryImage", () => {
	test("file library paths", () => {
		expect(isLibraryImage("/files/img/spawn.png", ORIGIN)).toBe(true);
		expect(isLibraryImage("/files/spawn%20base.png", ORIGIN)).toBe(true);
		expect(isLibraryImage("/files/img/spawn.png?key=abc", ORIGIN)).toBe(true);
		expect(
			isLibraryImage("https://map.example.com/files/a/b.png", ORIGIN),
		).toBe(true);
	});

	test("not files", () => {
		for (const src of [
			"/files",
			"/files/",
			"/files/img/",
			"/filesx/a.png",
			"/api/files/tree",
			"/blobs/abc.webp",
			"files/a.png",
			"https://example.org/files/a.png",
			"http://map.example.com/files/a.png",
			"//example.org/files/a.png",
			"/files/../api/me",
			"/files/%2e%2e/api/me",
			"data:image/png;base64,AAAA",
			"javascript:alert(1)",
			"",
		]) {
			expect(isLibraryImage(src, ORIGIN)).toBe(false);
		}
	});

	test("libraryImageSrc is relative to the origin", () => {
		expect(
			libraryImageSrc("https://map.example.com/files/a/b.png?key=k", ORIGIN),
		).toBe("/files/a/b.png?key=k");
		expect(
			libraryImageSrc("https://example.org/files/a.png", ORIGIN),
		).toBeNull();
	});
});

describe("player links with a UUID", () => {
	const uuid = "91ceb56f-4c48-4e21-b865-2b07d316950d";

	test("the UUID of a player's address is in the target, and in its href", () => {
		const target = classifyLink(
			`/wiki/Player:Omil?uuid=${uuid}#builds`,
			ORIGIN,
		);
		expect(target).toEqual({
			kind: "wiki",
			slug: "Player:Omil",
			section: "builds",
			uuid,
		});
		expect(targetHref(target as never)).toBe(
			`/wiki/Player:Omil?uuid=${uuid}#builds`,
		);
	});

	test("only a player's page takes one", () => {
		expect(classifyLink(`/wiki/Spawn?uuid=${uuid}`, ORIGIN)).toEqual({
			kind: "wiki",
			slug: "Spawn",
			section: null,
		});
	});
});
