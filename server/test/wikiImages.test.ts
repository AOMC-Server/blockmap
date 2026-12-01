import { afterAll, describe, expect, test } from "bun:test";
import {
	type Auth,
	addMember,
	call,
	cleanupTempDirs,
	makeTestApp,
	makeUser,
	png,
} from "./helpers";

afterAll(cleanupTempDirs);

type App = ReturnType<typeof makeTestApp>;

async function boot() {
	const t = makeTestApp();
	const mod = await makeUser(t.db, "mod");
	await addMember(t, "mod", "moderator");
	const alice = await makeUser(t.db, "alice");
	return { ...t, mod, alice };
}

async function addImage(t: App, user: Auth, name: string, data?: Uint8Array) {
	const body = data ?? (await png(4, 4, () => [200, 100, 50]));
	const res = await t.app.request(
		`/api/wiki/images?${new URLSearchParams({ name })}`,
		{
			method: "PUT",
			body: body as BlobPart,
			headers: {
				...(user?.auth ?? {}),
				"Content-Length": String(body.byteLength),
			},
		},
	);
	const text = await res.text();
	// biome-ignore lint/suspicious/noExplicitAny: test responses are inspected loosely
	return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
}

describe("the wiki's pictures", () => {
	test("any editor adds pictures to the Wiki folder; a taken name gets a number", async () => {
		const t = await boot();
		const first = await addImage(t, t.alice, "spawn.png");
		expect(first.status).toBe(201);
		expect(first.body.file.url).toBe("/files/Wiki/spawn.png");
		const second = await addImage(t, t.alice, "spawn.png");
		expect(second.body.file.url).toBe("/files/Wiki/spawn%20(2).png");

		const list = await call(t, t.alice, "GET", "/api/wiki/images?q=spawn");
		expect(list.body.images.map((i: { name: string }) => i.name)).toEqual([
			"spawn (2).png",
			"spawn.png",
		]);
	});

	test("anyone loads them as pictures, without a login; other files still need one", async () => {
		const t = await boot();
		await addImage(t, t.alice, "keep.png");
		const res = await t.app.request("/files/Wiki/keep.png");
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("image/png");
		expect(res.headers.get("Content-Disposition")).toStartWith("inline");

		const upload = await t.app.request("/api/files/upload?path=/&name=a.png", {
			method: "PUT",
			body: new Uint8Array([1, 2, 3]),
			headers: { ...(t.mod?.auth ?? {}), "Content-Length": "3" },
		});
		expect(upload.status).toBe(201);
		const hidden = await t.app.request("/files/a.png");
		expect(hidden.status).toBe(302);
	});

	test("only pictures, only editors, and the list needs a login", async () => {
		const t = await boot();
		expect((await addImage(t, t.alice, "notes.txt")).status).toBe(400);
		expect((await addImage(t, t.alice, "drawing.svg")).status).toBe(400);
		expect((await addImage(t, null, "a.png")).status).toBe(401);
		expect((await call(t, null, "GET", "/api/wiki/images")).status).toBe(401);
	});

	test("editors can't change the folder itself or others' files through the library", async () => {
		const t = await boot();
		const added = await addImage(t, t.alice, "a.png");
		const del = await call(
			t,
			t.alice,
			"DELETE",
			`/api/files/entries/${added.body.file.id}`,
		);
		expect(del.status).toBe(403);
	});
});
