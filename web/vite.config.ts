import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { prepaintScript } from "@aomc-server/block-ui/theme";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { prepaint } from "./src/prepaint";

const backend = process.env.BACKEND_URL ?? "http://localhost:3000";

/**
 * Files worth compressing: text and fonts (images are compressed already). Not index.html: the
 * server fills in each page's title and share tags, and compresses the result as it sends it.
 */
const COMPRESSIBLE =
	/\.(?:js|mjs|css|svg|json|txt|xml|ttf|otf|webmanifest|map)$/i;

/**
 * Writes a brotli (.br) and a gzip (.gz) copy next to each built file that compresses well, once,
 * at the strongest settings; the server sends them to browsers that take them.
 */
function precompress(dir: string) {
	const br = promisify(brotliCompress);
	const gz = promisify(gzip);
	return {
		name: "precompress",
		apply: "build" as const,
		async closeBundle() {
			const files = await readdir(dir, { recursive: true });
			await Promise.all(
				files
					.filter((f) => COMPRESSIBLE.test(f))
					.map(async (f) => {
						const path = join(dir, f);
						const data = await readFile(path);
						if (data.byteLength < 1024) return;
						const [b, g] = await Promise.all([
							br(data, {
								params: {
									[constants.BROTLI_PARAM_QUALITY]: 11,
									[constants.BROTLI_PARAM_SIZE_HINT]: data.byteLength,
								},
							}),
							gz(data, { level: 9 }),
						]);
						if (b.byteLength < data.byteLength * 0.9)
							await writeFile(`${path}.br`, b);
						if (g.byteLength < data.byteLength * 0.9)
							await writeFile(`${path}.gz`, g);
					}),
			);
		},
	};
}

export default defineConfig({
	plugins: [
		preact(),
		precompress(join(import.meta.dirname, "dist")),
		{
			// Applies the saved look before the first paint (see src/prepaint.ts).
			name: "prepaint",
			transformIndexHtml: () => [
				{
					tag: "script",
					injectTo: "head-prepend",
					children: prepaintScript(prepaint),
				},
			],
		},
	],
	server: {
		proxy: {
			"/api": backend,
			"/blobs": backend,
			"^/map/": backend,
			"/auth": backend,
			"/scalar": backend,
			// Files are downloaded from the server; folders (ending in /) are pages of the app.
			"/files": {
				target: backend,
				bypass: (req) => {
					const path = req.url?.split("?")[0] ?? "";
					return path === "/files" || path.endsWith("/")
						? "/index.html"
						: undefined;
				},
			},
		},
	},
});
