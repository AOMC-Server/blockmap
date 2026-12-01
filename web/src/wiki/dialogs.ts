import type { WikiPage } from "@blockmap/shared/wikiApi";
import { signal } from "@preact/signals";

/** The dialog open over the wiki, if any. Shown by WikiDialogs. */
export const wikiDialog = signal<
	| { kind: "new" }
	| { kind: "link"; page: Pick<WikiPage, "slug" | "title"> }
	| null
>(null);

/** "New page": a title, optionally shown on the map (none, features, a layer or a player), then the editor. */
export function openNewPageDialog(): void {
	wikiDialog.value = { kind: "new" };
}

/** "Link to the map…": which features, layers or players show this page. */
export function openLinkDialog(page: Pick<WikiPage, "slug" | "title">): void {
	wikiDialog.value = {
		kind: "link",
		page: { slug: page.slug, title: page.title },
	};
}
