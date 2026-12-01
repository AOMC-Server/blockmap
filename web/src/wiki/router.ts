import { signal } from "@preact/signals";
import { setNavigator } from "./navigation";
import { isWikiUrl } from "./route";

export type WikiLocation = { pathname: string; search: string; hash: string };

const here = (): WikiLocation => ({
	pathname: location.pathname,
	search: location.search,
	hash: location.hash,
});

/** The address the wiki shows. Changes with `goto`, back and forward. */
export const wikiLocation = signal<WikiLocation>(here());

/** Moves within the wiki without loading the page. `replace` changes the current entry instead of adding one. */
export function goto(url: string, replace = false) {
	if (replace) history.replaceState(null, "", url);
	else history.pushState(null, "", url);
	wikiLocation.value = here();
}

/**
 * While the wiki is shown: back and forward follow the address, and links into the wiki (in its
 * markup or anywhere else the app navigates) are followed without a page load. Other links load
 * their page as usual. Returns the function that undoes this.
 */
export function installRouter(): () => void {
	const onPop = () => {
		wikiLocation.value = here();
	};
	window.addEventListener("popstate", onPop);
	setNavigator((url) => {
		if (isWikiUrl(url)) goto(url);
		else location.assign(url);
	});
	return () => {
		window.removeEventListener("popstate", onPop);
		setNavigator(null);
	};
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
