import { MAX_FILTER_LENGTH } from "@blockmap/shared/featureFilter";
import { MAX_SECTION } from "@blockmap/shared/pageLinks";
import type { View } from "@blockmap/shared/view";
import { MAX_TITLE, slugKey } from "@blockmap/shared/wiki";

/** A wiki page shown beside the map: its title or slug, and optionally one of its sections. */
export type UrlPage = { slug: string; section: string | null };

export type UrlState = {
	dim: string | null;
	view: Partial<View>;
	rev: number | null;
	embed: boolean;
	/** The layers a shared link shows, or null to show each layer's default. */
	layers: number[] | null;
	/** A feature to go to once the layers have loaded (links from a player's page). */
	feature: number | null;
	/** The feature filter a shared link carries, or null. Never written back to the address bar. */
	filter: string | null;
	/** The wiki page open in the side panel (`page`, with `section`), or null. */
	page: UrlPage | null;
};

const num = (value: string | null): number | undefined => {
	if (value === null || value.trim() === "") return undefined;
	const n = Number(value);
	return Number.isFinite(n) ? n : undefined;
};

/** "1,2,3" to [1, 2, 3], skipping anything that is not a layer id; "" is no layers at all. */
function parseLayers(value: string | null): number[] | null {
	if (value === null) return null;
	return value
		.split(",")
		.map((s) => num(s))
		.filter(
			(n): n is number => n !== undefined && Number.isInteger(n) && n > 0,
		);
}

function parseFilter(value: string | null): string | null {
	const text = value?.trim() ?? "";
	return text === "" || text.length > MAX_FILTER_LENGTH ? null : text;
}

/**
 * `page` is a title or slug (the wiki's own address form, with spaces or underscores); `section`
 * is the anchor of a heading in it. A page the wiki reserves (`Special:`) is not one to show.
 */
function parsePage(
	slug: string | null,
	section: string | null,
): UrlPage | null {
	const title = slug?.trim() ?? "";
	if (title === "" || title.length > MAX_TITLE) return null;
	if (slugKey(title).startsWith("special:")) return null;
	const anchor = section?.trim() ?? "";
	return {
		slug: title,
		section: anchor === "" || anchor.length > MAX_SECTION ? null : anchor,
	};
}

export function parseUrl(search: string): UrlState {
	const q = new URLSearchParams(search);
	const rev = num(q.get("rev"));
	const feature = num(q.get("feature"));
	return {
		dim: q.get("dim"),
		view: {
			centerX: num(q.get("x")),
			centerZ: num(q.get("z")),
			zoom: num(q.get("zoom")),
		},
		rev: rev !== undefined && Number.isInteger(rev) && rev >= 0 ? rev : null,
		embed: q.get("embed") === "1",
		layers: parseLayers(q.get("layers")),
		feature:
			feature !== undefined && Number.isInteger(feature) && feature > 0
				? feature
				: null,
		filter: parseFilter(q.get("filter")),
		page: parsePage(q.get("page"), q.get("section")),
	};
}

export function formatUrl(state: {
	dim: string;
	view: View;
	rev: number | null;
	embed: boolean;
	page?: UrlPage | null;
}): string {
	const q = new URLSearchParams();
	q.set("dim", state.dim);
	q.set("x", String(Math.round(state.view.centerX)));
	q.set("z", String(Math.round(state.view.centerZ)));
	q.set("zoom", String(Math.round(state.view.zoom * 100) / 100));
	if (state.rev !== null) q.set("rev", String(state.rev));
	if (state.embed) q.set("embed", "1");
	if (state.page) {
		q.set("page", state.page.slug);
		if (state.page.section) q.set("section", state.page.section);
	}
	return `?${q}`;
}
