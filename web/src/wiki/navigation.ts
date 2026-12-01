import { navigate as route } from "../router";

export type Navigate = (url: string) => void;

/** Following an internal link: the app's router shows the screens it has and loads any other page. */
let navigator: Navigate = (url) => route(url);

/** Replaces how internal links are followed, for tests. */
export function setNavigator(fn: Navigate | null) {
	navigator = fn ?? ((url) => route(url));
}

export function navigate(url: string) {
	navigator(url);
}

/** A click the browser should handle itself: another button, or a modifier that opens a tab or window. */
export function isModifiedClick(e: MouseEvent): boolean {
	return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}
