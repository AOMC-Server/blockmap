export type Navigate = (url: string) => void;

/**
 * Until the app routes between pages without a reload (each page is still its own document, and
 * only the files library follows `popstate` itself), following an internal link loads the page.
 */
let navigator: Navigate = (url) => location.assign(url);

/** Replaces how internal links are followed in-app, e.g. with a router that pushes history and swaps the page. */
export function setNavigator(fn: Navigate | null) {
	navigator = fn ?? ((url) => location.assign(url));
}

export function navigate(url: string) {
	navigator(url);
}

/** A click the browser should handle itself: another button, or a modifier that opens a tab or window. */
export function isModifiedClick(e: MouseEvent): boolean {
	return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}
