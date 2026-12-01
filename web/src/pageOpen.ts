import { effect, signal } from "@preact/signals";
import { sidePanel } from "./state";

/** A wiki page open in the side panel beside the map, and the heading of it to show. */
export type OpenPage = {
	slug: string;
	section: string | null;
	/**
	 * Fit the map to the features that link to the page once it is shown. Set when the page is
	 * opened by a click (Read, a link); not when the map's address names it.
	 */
	fit: boolean;
};

/** The page the side panel shows, or null. The map's address carries it (`page`, `section`). */
export const pageOpen = signal<OpenPage | null>(null);

export function openWikiPage(
	slug: string,
	section: string | null = null,
	fit = false,
) {
	pageOpen.value = { slug, section, fit };
}

export function closeWikiPage() {
	pageOpen.value = null;
}

/**
 * The side panels (layers, filter, history) and the wiki page share the same place on the right:
 * opening one closes the other. Returns the function that stops this.
 */
export function keepPanelsApart(): () => void {
	const stopPageClosesPanel = effect(() => {
		if (sidePanel.value !== null && pageOpen.peek() !== null)
			pageOpen.value = null;
	});
	const stopPanelClosesPage = effect(() => {
		if (pageOpen.value !== null && sidePanel.peek() !== null)
			sidePanel.value = null;
	});
	return () => {
		stopPageClosesPanel();
		stopPanelClosesPage();
	};
}

/** The features (of the layers given) that link to a page, each once. A link to a deleted page does not count. */
export function featuresLinkingTo<
	F extends { id: number; page?: { id: number; deleted?: boolean } | null },
>(layers: readonly { features: readonly F[] }[], pageId: number): F[] {
	const seen = new Set<number>();
	const out: F[] = [];
	for (const layer of layers) {
		for (const f of layer.features) {
			if (f.page?.id !== pageId || f.page.deleted || seen.has(f.id)) continue;
			seen.add(f.id);
			out.push(f);
		}
	}
	return out;
}

/**
 * The linked features of the other dimensions that are shown: grouped by dimension, in the order
 * of `dimensions`, leaving out the dimension being viewed and any that are not shown.
 */
export function linkedElsewhere<T extends { dimension: string }>(
	features: readonly T[],
	current: string | null,
	dimensions: readonly { slug: string }[],
): { slug: string; features: T[] }[] {
	const out: { slug: string; features: T[] }[] = [];
	for (const d of dimensions) {
		if (d.slug === current) continue;
		const here = features.filter((f) => f.dimension === d.slug);
		if (here.length > 0) out.push({ slug: d.slug, features: here });
	}
	return out;
}
