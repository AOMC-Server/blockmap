import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { Hono } from "hono";
import { chooseEncoding, compression } from "../src/compression";
import { cleanupTempDirs, makeTempDir, makeTestApp } from "./helpers";

afterAll(cleanupTempDirs);

const BIG = JSON.stringify({
	rows: Array.from({ length: 200 }, (_, i) => ({ i, name: `row ${i}` })),
});

async function decoded(res: Response): Promise<string> {
	const encoding = res.headers.get("content-encoding");
	if (!encoding || !res.body) return res.text();
	return new Response(
		res.body.pipeThrough(
			new DecompressionStream(encoding as CompressionFormat),
		),
	).text();
}

function miniApp() {
	return new Hono()
		.use(compression)
		.get("/json", (c) => c.json(JSON.parse(BIG)))
		.get("/small", (c) => c.json({ ok: true }))
		.get("/png", (c) =>
			c.body(new Uint8Array(4096), 200, { "Content-Type": "image/png" }),
		)
		.get("/events", (c) =>
			c.body("data: x\n\n".repeat(500), 200, {
				"Content-Type": "text/event-stream",
			}),
		)
		.get("/download", (c) =>
			c.body(BIG, 200, {
				"Content-Type": "text/plain",
				"Accept-Ranges": "bytes",
				"Content-Length": String(BIG.length),
			}),
		)
		.get("/etag", (c) =>
			c.body(BIG, 200, { "Content-Type": "application/json", ETag: '"abc"' }),
		);
}

describe("compression", () => {
	test("picks zstd, then gzip, from Accept-Encoding", () => {
		expect(chooseEncoding("gzip, deflate, br, zstd")).toBe("zstd");
		expect(chooseEncoding("gzip, deflate, br")).toBe("gzip");
		expect(chooseEncoding("zstd;q=0, gzip;q=0.5")).toBe("gzip");
		expect(chooseEncoding("*")).toBe("zstd");
		expect(chooseEncoding("br")).toBeNull();
		expect(chooseEncoding(undefined)).toBeNull();
	});

	test("compresses JSON the client can take, and it decodes to the same", async () => {
		const app = miniApp();
		for (const [accept, encoding] of [
			["gzip, deflate, br, zstd", "zstd"],
			["gzip", "gzip"],
		] as const) {
			const res = await app.request("/json", {
				headers: { "Accept-Encoding": accept },
			});
			expect(res.headers.get("content-encoding")).toBe(encoding);
			expect(res.headers.get("vary")).toContain("Accept-Encoding");
			expect(await decoded(res)).toBe(BIG);
		}
		const plain = await app.request("/json");
		expect(plain.headers.get("content-encoding")).toBeNull();
		expect(await plain.text()).toBe(BIG);
	});

	test("leaves small bodies, images, event streams and resumable downloads alone", async () => {
		const app = miniApp();
		for (const path of ["/small", "/png", "/events", "/download"]) {
			const res = await app.request(path, {
				headers: { "Accept-Encoding": "gzip, zstd" },
			});
			expect([path, res.headers.get("content-encoding")]).toEqual([path, null]);
		}
		const download = await app.request("/download", {
			headers: { "Accept-Encoding": "gzip" },
		});
		expect(download.headers.get("content-length")).toBe(String(BIG.length));
	});

	test("a strong ETag becomes weak once the body is compressed", async () => {
		const res = await miniApp().request("/etag", {
			headers: { "Accept-Encoding": "gzip" },
		});
		expect(res.headers.get("etag")).toBe('W/"abc"');
	});

	test("the app compresses its API answers", async () => {
		const { app } = makeTestApp();
		const res = await app.request("/api/openapi.json", {
			headers: { "Accept-Encoding": "gzip" },
		});
		expect(res.headers.get("content-encoding")).toBe("gzip");
		expect(JSON.parse(await decoded(res)).openapi).toStartWith("3.");
	});

	test("built files are sent pre-compressed when the client takes it", async () => {
		const dist = makeTempDir("blockmap-dist-");
		mkdirSync(join(dist, "assets"));
		writeFileSync(
			join(dist, "index.html"),
			"<!doctype html><title>app</title>",
		);
		const js = `console.log(${JSON.stringify(BIG)})`;
		writeFileSync(join(dist, "assets", "app-abc.js"), js);
		writeFileSync(
			join(dist, "assets", "app-abc.js.br"),
			brotliCompressSync(js),
		);
		writeFileSync(join(dist, "assets", "app-abc.js.gz"), gzipSync(js));
		const { app } = makeTestApp({ WEB_DIST: dist });

		const br = await app.request("/assets/app-abc.js", {
			headers: { "Accept-Encoding": "gzip, br, zstd" },
		});
		expect(br.headers.get("content-encoding")).toBe("br");
		expect(br.headers.get("content-type")).toContain("javascript");
		expect(br.headers.get("cache-control")).toContain("immutable");
		const gz = await app.request("/assets/app-abc.js", {
			headers: { "Accept-Encoding": "gzip" },
		});
		expect(gz.headers.get("content-encoding")).toBe("gzip");
		expect(await decoded(gz)).toBe(js);
		const plain = await app.request("/assets/app-abc.js");
		expect(plain.headers.get("content-encoding")).toBeNull();
		expect(await plain.text()).toBe(js);
	});
});
