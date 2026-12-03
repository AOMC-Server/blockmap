import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { viewerUrlForRoot } from "@blockmap/shared/legacyLink";
import { type Context, Hono } from "hono";
import { serveStatic } from "hono/bun";
import { IMMUTABLE } from "../cache";
import { injectMeta, injectTitle, type PageMeta } from "../html";
import { loadMap } from "../permissions";
import { resolvePreviewTarget, viewQuerySchema } from "../previewTarget";
import { siteName } from "../siteName";
import type { AppEnv } from "../types";
import { type WikiAddress, wikiShareMeta } from "../wikiShare";

const notFound = (c: Context<AppEnv>) => c.json({ error: "not found" }, 404);

/** Serves the built web app, with index.html as the fallback for client-side routes. */
export function staticRoutes(distDir: string) {
	const app = new Hono<AppEnv>();
	for (const prefix of ["/api", "/auth", "/blobs", "/map"])
		app.all(`${prefix}/*`, notFound);
	const indexPath = join(distDir, "index.html");
	if (!existsSync(indexPath)) return app;

	// The build does not change while the server runs, so read it on first use.
	let indexHtml: Promise<string> | undefined;
	const readIndex = () => {
		indexHtml ??= Bun.file(indexPath).text();
		return indexHtml;
	};

	/** Share tags for the viewer at "/v2/", from the view in the query string. */
	async function metaFor(c: Context<AppEnv>): Promise<PageMeta | null> {
		const { db, env } = c.var;
		const query = viewQuerySchema.safeParse(
			Object.fromEntries(new URL(c.req.url).searchParams),
		);
		if (!query.success) return null;
		const target = await resolvePreviewTarget(
			db,
			env,
			await loadMap(db),
			query.data,
		);
		if (!target) return null;

		const { x, z, zoom, rev } = target.params;
		const view = new URLSearchParams({
			dim: target.dimensionSlug,
			x: String(x),
			z: String(z),
			zoom: String(zoom),
		});
		if (query.data.rev !== undefined) view.set("rev", String(rev));
		if (query.data.layers !== undefined)
			view.set("layers", (target.params.layers ?? []).join(","));
		if (query.data.filter !== undefined)
			view.set("filter", target.params.filter ?? "");
		const withBase = (path: string) => {
			const url = new URL(path, env.PUBLIC_URL);
			url.search = view.toString();
			return url.toString();
		};
		return {
			siteName: target.mapName,
			title: `${target.mapName}: ${target.dimensionName}`,
			description: `${target.mapName}, ${target.dimensionName}, around x ${x}, z ${z}${query.data.rev !== undefined ? ` (revision ${rev})` : ""}`,
			url: withBase("/v2/"),
			image: withBase("/api/preview.png"),
		};
	}

	/** Share tags for a wiki address, or the plain title when it has no live page. */
	async function wikiPage(c: Context<AppEnv>, address: WikiAddress) {
		const html = await readIndex();
		const meta = wikiShareMeta(c.var.db, c.var.env, address);
		c.header("Cache-Control", "no-cache");
		return c.html(
			meta ? injectMeta(html, meta) : injectTitle(html, siteName(c.var.db)),
		);
	}

	// serveStatic resolves its root against the working directory.
	const root = relative(process.cwd(), distDir) || ".";
	return app
		.get("/", (c) =>
			c.redirect(viewerUrlForRoot(new URL(c.req.url).search), 302),
		)
		.get("/v2", (c) => c.redirect(`/v2/${new URL(c.req.url).search}`, 302))
		.get("/v2/", async (c) => {
			const html = await readIndex();
			const meta = await metaFor(c);
			c.header("Cache-Control", "no-cache");
			return c.html(
				meta ? injectMeta(html, meta) : injectTitle(html, siteName(c.var.db)),
			);
		})
		.get("/wiki", (c) => wikiPage(c, { home: true }))
		.get("/wiki/", (c) => wikiPage(c, { home: true }))
		.get("/wiki/:slug", (c) => wikiPage(c, { slug: c.req.param("slug") }))
		.use(
			"*",
			serveStatic({
				root,
				// The build writes .br and .gz next to the files that compress well.
				precompressed: true,
				onFound: (path, c) => {
					if (path.includes("/assets/")) {
						c.header("Cache-Control", IMMUTABLE);
					}
				},
			}),
		)
		.get("*", async (c) => {
			const html = await readIndex();
			c.header("Cache-Control", "no-cache");
			return c.html(injectTitle(html, siteName(c.var.db)));
		});
}
