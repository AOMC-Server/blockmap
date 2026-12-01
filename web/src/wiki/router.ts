import { navigate, type Where, where } from "../router";

export type WikiLocation = Where;

/** The address the wiki shows: the app's address, which `goto`, back and forward change. */
export const wikiLocation = where;

/** Moves within the wiki without loading the page. `replace` changes the current entry instead of adding one. */
export const goto = (url: string, replace = false) => navigate(url, replace);

/** Following links and the back button is the app's router now; kept so the wiki can still ask. */
export function installRouter(): () => void {
	return () => {};
}

/** Scrolls to the section named by a `#hash`, if it is on the page. */
export function scrollToHash(hash: string): boolean {
	let id: string;
	try {
		id = decodeURIComponent(hash.replace(/^#/, ""));
	} catch {
		return false;
	}
	if (id === "") return false;
	const el = document.getElementById(id);
	if (!el) return false;
	el.scrollIntoView();
	return true;
}

/** Back to the top of the page's scrolling area. */
export function scrollPageToTop() {
	document.querySelector<HTMLElement>(".page-root > main.page")?.scrollTo(0, 0);
}
