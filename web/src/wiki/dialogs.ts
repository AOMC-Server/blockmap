import type { WikiPage } from "@blockmap/shared/wikiApi";

/*
 * The two dialogs that create and link pages. Until they are built, each one only logs, so the
 * buttons that call them are in place. Replace the bodies here; the callers do not change.
 */

/** "New page": a title, optionally shown on the map (none, features, a layer or a player), then the editor. */
export function openNewPageDialog(): void {
	console.debug("New page: the dialog is not built yet");
}

/** "Link to the map…": which features, layers or players show this page. */
export function openLinkDialog(page: Pick<WikiPage, "slug" | "title">): void {
	console.debug("Link to the map: the dialog is not built yet", page.slug);
}
