import type { Point } from "@blockmap/shared";
import {
	MAX_DIRECTIVE_ROWS,
	normalizeTitle,
	pageUrl,
	parseBody,
	plainText,
} from "@blockmap/shared/wiki";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { mapInfo, pageCurrent } from "./db/schema";
import { framedView, pointsOf } from "./directives";
import type { Env } from "./env";
import type { PageMeta } from "./html";
import { linkedSubjects, type Viewer } from "./pageLinks";
import { findPageBySlug, type PageCurrentRow } from "./pages";
import { siteName } from "./siteName";

/** The wiki address a share tag is made for: the front page at `/wiki`, or the page at `/wiki/<slug>`. */
export type WikiAddress = { home: true } | { slug: string };

const DESCRIPTION_MAX = 300;
const LIBRARY = "/files/";

/** Share tags are read by people who are not signed in, so only what anyone may see is used (W9.2, W9.3). */
const ANONYMOUS: Viewer = { user: null, role: "viewer" };

/** The live page an address shows, or null: a special page, an unknown or deleted page, or no front page. */
function pageAt(db: Db, address: WikiAddress): PageCurrentRow | null {
	if ("home" in address)
		return (
			db
				.select({ page: pageCurrent })
				.from(mapInfo)
				.innerJoin(pageCurrent, eq(pageCurrent.pageId, mapInfo.homePageId))
				.where(eq(pageCurrent.deleted, false))
				.get()?.page ?? null
		);
	if (/^special:/i.test(normalizeTitle(address.slug))) return null;
	const found = findPageBySlug(db, address.slug);
	return found && !found.row.deleted ? found.row : null;
}

/** The text cut to at most `max` characters at a word boundary, with an ellipsis when it was cut. */
function clipText(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The `image` property as an absolute address in the file library (W4.11), or null when it is not one. */
function pictureOf(value: string | undefined, base: URL): string | null {
	if (!value) return null;
	const img = parseBody(value)
		.tree.children.flatMap((n) => (n.type === "paragraph" ? n.children : []))
		.find((n) => n.type === "image");
	let url: URL;
	try {
		url = new URL(img?.type === "image" ? img.url : value.trim(), base);
	} catch {
		return null;
	}
	const isFile =
		url.origin === base.origin &&
		url.pathname.startsWith(LIBRARY) &&
		url.pathname.length > LIBRARY.length &&
		!url.pathname.endsWith("/");
	return isFile ? url.href : null;
}

/**
 * A map picture of the features that link to a page and that anyone may see, framed on them and
 * drawn with the page's filter. The dimension is the one with most of them. Null when there are none.
 * Reads at most MAX_DIRECTIVE_ROWS features: this answers an anonymous request, and the frame of a
 * page with more links than that does not need them all.
 */
function previewOf(
	db: Db,
	env: Env,
	pageId: number,
	slug: string,
): string | null {
	// A quote in the slug cannot be written in a filter term.
	if (slug.includes('"')) return null;
	const features = linkedSubjects(db, ANONYMOUS, pageId, {
		maxFeatures: MAX_DIRECTIVE_ROWS,
	}).features;
	const counts = new Map<string, number>();
	for (const f of features)
		counts.set(f.dimension, (counts.get(f.dimension) ?? 0) + 1);
	let dimension: string | undefined;
	for (const [name, count] of counts)
		if (dimension === undefined || count > (counts.get(dimension) ?? 0))
			dimension = name;
	if (dimension === undefined) return null;
	const points: Point[] = features
		.filter((f) => f.dimension === dimension)
		.flatMap((f) => pointsOf(f));
	if (points.length === 0) return null;
	const { view } = framedView(
		dimension,
		points,
		`page:"${slug}"`,
		env.MAX_ZOOM,
	);
	return new URL(`/api/preview.png?${view}`, env.PUBLIC_URL).href;
}

/**
 * The share tags (title, summary and picture) of a wiki address, for link previews such as
 * Discord's. The picture is the page's `image` property when it is in the file library, else a map
 * picture of the features linked to it. Null when there is no live page to describe, so the
 * plain site title is used. A slug that names a redirect describes the page it leads to.
 */
export function wikiShareMeta(
	db: Db,
	env: Env,
	address: WikiAddress,
): PageMeta | null {
	const page = pageAt(db, address);
	if (!page) return null;
	const site = siteName(db);
	const url = "home" in address ? "/wiki" : pageUrl(page.slug);
	const base = new URL(env.PUBLIC_URL);
	return {
		siteName: site,
		title: `${page.title} – ${site}`,
		description: clipText(plainText(page.summary), DESCRIPTION_MAX),
		url: new URL(url, base).href,
		image:
			pictureOf(page.properties.image, base) ??
			previewOf(db, env, page.pageId, page.slug),
	};
}
