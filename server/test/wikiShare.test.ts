import { afterAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootTiles, call, cleanupTempDirs, makeTempDir } from "./helpers";

afterAll(cleanupTempDirs);

const INDEX = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="UTF-8" />
		<title>Blockmap</title>
	</head>
	<body><div id="app"></div></body>
</html>`;

const BODY = `An iron farm for the village.

## Layout

It has a clock.
`;

async function boot() {
	const dist = makeTempDir("blockmap-dist-");
	writeFileSync(join(dist, "index.html"), INDEX);
	return bootTiles(
		{
			WEB_DIST: dist,
			PUBLIC_URL: "https://map.example.com",
			SESSION_SECRET: "test-secret-0123456789",
		},
		{ owner: true },
	);
}
type App = Awaited<ReturnType<typeof boot>>;

async function makePage(t: App, title: string, body = BODY) {
	const res = await call(t, t.editor, "POST", "/api/wiki/pages", {
		title,
		body,
	});
	expect(res.status).toBe(201);
	return res.body as { id: number; slug: string; revisionId: number };
}

async function makeLayer(t: App, name: string, visibility: string) {
	const res = await call(t, t.editor, "POST", "/api/layers", {
		dimension: "overworld",
		name,
		color: "red",
		visibility,
	});
	expect(res.status).toBe(201);
	return res.body.layer.id as number;
}

async function addPin(
	t: App,
	layer: number,
	name: string,
	at: [number, number],
) {
	const res = await call(t, t.editor, "POST", `/api/layers/${layer}/features`, {
		type: "pin",
		name,
		geometry: at,
	});
	expect(res.status).toBe(201);
	return res.body.feature as { id: number };
}

async function linkFeature(t: App, featureId: number, slug: string) {
	const res = await call(t, t.editor, "PATCH", `/api/features/${featureId}`, {
		page: { slug },
	});
	expect(res.status).toBe(200);
}

const view = async (t: App, path: string) => {
	const res = await t.app.request(path);
	expect(res.status).toBe(200);
	return res.text();
};

const meta = (html: string, key: string) =>
	new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`).exec(
		html,
	)?.[1];

/** An attribute value as the URL it holds (undoes the HTML escaping). */
const unescaped = (value: string | undefined) =>
	value
		?.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&");

const plainTitle = "<title>Blockmap</title>";

describe("share tags on /wiki/<slug>", () => {
	test("a page gets its title, summary and address; encoded slugs work too", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		const html = await view(t, "/wiki/Iron_farm");
		expect(html).toContain("<title>Iron farm – Blockmap</title>");
		expect(meta(html, "og:title")).toBe("Iron farm – Blockmap");
		expect(meta(html, "og:site_name")).toBe("Blockmap");
		expect(meta(html, "og:description")).toBe("An iron farm for the village.");
		expect(meta(html, "og:url")).toBe("https://map.example.com/wiki/Iron_farm");
		expect(meta(html, "twitter:card")).toBe("summary");
		expect(meta(html, "og:image")).toBeUndefined();
		expect(html).toContain('<div id="app">');

		const spaced = await view(t, "/wiki/Iron%20farm");
		expect(meta(spaced, "og:url")).toBe(
			"https://map.example.com/wiki/Iron_farm",
		);
	});

	test("the image property is the picture when it is a file of the library", async () => {
		const t = await boot();
		await makePage(
			t,
			"Spawn",
			"---\nimage: /files/img/spawn.png\n---\nThe spawn.\n",
		);
		await makePage(
			t,
			"Base",
			"---\nimage: ![Spawn](/files/spawn%20base.png)\n---\nA base.\n",
		);
		const spawn = await view(t, "/wiki/Spawn");
		expect(meta(spawn, "og:image")).toBe(
			"https://map.example.com/files/img/spawn.png",
		);
		expect(meta(spawn, "twitter:image")).toBe(
			"https://map.example.com/files/img/spawn.png",
		);
		expect(meta(spawn, "twitter:card")).toBe("summary_large_image");
		expect(spawn).toContain('<meta property="og:image:width" content="1200">');

		expect(meta(await view(t, "/wiki/Base"), "og:image")).toBe(
			"https://map.example.com/files/spawn%20base.png",
		);
	});

	test("an image that is not a file of the library is not used", async () => {
		const t = await boot();
		await makePage(
			t,
			"Remote",
			"---\nimage: https://evil.example/x.png\n---\nNo picture.\n",
		);
		await makePage(t, "Folder", "---\nimage: /files/img/\n---\nNo picture.\n");
		for (const slug of ["Remote", "Folder"]) {
			const html = await view(t, `/wiki/${slug}`);
			expect(meta(html, "og:image")).toBeUndefined();
			expect(meta(html, "twitter:card")).toBe("summary");
			expect(html).not.toContain("evil.example");
		}
	});

	test("without a picture, the picture is a map of the public features linked to the page", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const bases = await makeLayer(t, "Bases", "public");
		const farm = await addPin(t, bases, "Farm", [10, 20]);
		await linkFeature(t, farm.id, page.slug);

		const html = await view(t, "/wiki/Iron_farm");
		const image = new URL(unescaped(meta(html, "og:image")) ?? "");
		expect(image.origin + image.pathname).toBe(
			"https://map.example.com/api/preview.png",
		);
		expect(image.searchParams.get("dim")).toBe("overworld");
		expect(image.searchParams.get("filter")).toBe('page:"Iron_farm"');
		expect(image.searchParams.get("x")).toBe("10");
		expect(image.searchParams.get("z")).toBe("20");
		expect(meta(html, "twitter:card")).toBe("summary_large_image");
		expect(meta(html, "twitter:image")).toBe(meta(html, "og:image"));
	});

	test("private features linked to a page neither show nor shape its picture", async () => {
		const t = await boot();
		const alone = await makePage(t, "Secret base");
		const secret = await makeLayer(t, "Secret", "private");
		const hidden = await addPin(t, secret, "Hidden", [900, 900]);
		await linkFeature(t, hidden.id, alone.slug);

		const hiddenOnly = await view(t, "/wiki/Secret_base");
		expect(meta(hiddenOnly, "og:image")).toBeUndefined();
		expect(meta(hiddenOnly, "twitter:card")).toBe("summary");
		expect(hiddenOnly).not.toContain("Hidden");
		expect(hiddenOnly).not.toContain("900");

		const mixed = await makePage(t, "Mixed");
		const bases = await makeLayer(t, "Bases", "public");
		const farm = await addPin(t, bases, "Farm", [10, 20]);
		await linkFeature(t, farm.id, mixed.slug);
		const hiddenToo = await addPin(t, secret, "Hidden too", [-700, -700]);
		await linkFeature(t, hiddenToo.id, mixed.slug);

		const html = await view(t, "/wiki/Mixed");
		const image = new URL(unescaped(meta(html, "og:image")) ?? "");
		expect(image.searchParams.get("x")).toBe("10");
		expect(image.searchParams.get("z")).toBe("20");
		expect(html).not.toContain("Hidden");
	});

	test("a redirected slug describes the page it leads to", async () => {
		const t = await boot();
		const page = await makePage(t, "Iron farm");
		const renamed = await call(
			t,
			t.editor,
			"PUT",
			"/api/wiki/pages/Iron_farm",
			{ baseRevisionId: page.revisionId, title: "Iron ore", body: BODY },
		);
		expect(renamed.status).toBe(200);

		const html = await view(t, "/wiki/Iron_farm");
		expect(html).toContain("<title>Iron ore – Blockmap</title>");
		expect(meta(html, "og:url")).toBe("https://map.example.com/wiki/Iron_ore");
	});

	test("deleted and unknown pages keep the plain title", async () => {
		const t = await boot();
		await makePage(t, "Gone");
		await call(t, t.editor, "DELETE", "/api/wiki/pages/Gone", {});
		for (const path of ["/wiki/Gone", "/wiki/Nowhere"]) {
			const html = await view(t, path);
			expect(html).toContain(plainTitle);
			expect(meta(html, "og:title")).toBeUndefined();
			expect(meta(html, "og:url")).toBeUndefined();
		}
	});

	test("special pages and other wiki subpages keep the plain title", async () => {
		const t = await boot();
		await makePage(t, "Iron farm");
		for (const path of [
			"/wiki/Special:AllPages",
			"/wiki/special:Search?q=iron",
			"/wiki/Iron_farm/history",
			"/wiki/Iron_farm/edit",
		]) {
			const html = await view(t, path);
			expect(html).toContain(plainTitle);
			expect(meta(html, "og:title")).toBeUndefined();
		}
	});

	test("titles, summaries and pictures are escaped", async () => {
		const t = await boot();
		const title = 'Tom & "Jerry" <b>';
		await makePage(
			t,
			title,
			'---\nimage: /files/a&b"c.png\n---\nA <b>bold</b> & "quoted" claim.\n',
		);
		const html = await view(
			t,
			`/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
		);
		expect(html).not.toContain("<b>");
		expect(meta(html, "og:title")).toBe(
			"Tom &amp; &quot;Jerry&quot; &lt;b&gt; – Blockmap",
		);
		expect(meta(html, "og:description")).toBe(
			"A &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot; claim.",
		);
		expect(html.split("</head>")).toHaveLength(2);
	});

	test("a long summary is cut at a word boundary, with an ellipsis", async () => {
		const t = await boot();
		const text = Array.from({ length: 200 }, () => "word").join(" ");
		await makePage(t, "Long", `${text}.\n`);
		const description = unescaped(
			meta(await view(t, "/wiki/Long"), "og:description"),
		) as string;
		expect(description.length).toBeLessThanOrEqual(300);
		expect(description.length).toBeGreaterThan(250);
		expect(description.endsWith("…")).toBe(true);
		const cut = description.slice(0, -1);
		expect(text.startsWith(`${cut} `)).toBe(true);
	});

	test("the page's picture is used on the front page at /wiki and /wiki/", async () => {
		const t = await boot();
		expect(await view(t, "/wiki")).toContain(plainTitle);
		expect(await view(t, "/wiki/")).toContain(plainTitle);

		await makePage(t, "Iron farm");
		const set = await call(t, t.owner, "PUT", "/api/wiki/home", {
			slug: "Iron farm",
		});
		expect(set.status).toBe(200);
		for (const path of ["/wiki", "/wiki/"]) {
			const html = await view(t, path);
			expect(html).toContain("<title>Iron farm – Blockmap</title>");
			expect(meta(html, "og:url")).toBe("https://map.example.com/wiki");
			expect(meta(html, "og:description")).toBe(
				"An iron farm for the village.",
			);
		}
	});
});
