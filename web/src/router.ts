import { upgradeLegacyQuery, VIEWER_PATH } from "@blockmap/shared/legacyLink";
import { signal } from "@preact/signals";

/**
 * Going between the map and the pages that sit over it (the wiki, players, statistics, settings,
 * management, privacy) happens inside one document: the map stays alive underneath, with its
 * decoded tiles, and coming back to it is instant. Anything else (the file library, invitations,
 * downloads, the API) is a normal page load.
 */

export type Where = { pathname: string; search: string; hash: string };

const here = (): Where => ({
	pathname: location.pathname,
	search: location.search,
	hash: location.hash,
});

/** The address being shown. Changes with `navigate`, back and forward. */
export const where = signal<Where>(here());

export type Screen =
	| "map"
	| "wiki"
	| "players"
	| "settings"
	| "manage"
	| "stats"
	| "privacy";

const SIMPLE: Readonly<Record<string, Screen>> = {
	"/players": "players",
	"/settings": "settings",
	"/manage": "manage",
	"/stats": "stats",
	"/privacy": "privacy",
};

/** The screen of a path, or null when the path is not one this document shows. */
export function screenOf(pathname: string): Screen | null {
	const path = pathname.replace(/\/+$/, "");
	if (path === "" || path === "/v2") return "map";
	if (path === "/wiki" || path.startsWith("/wiki/")) return "wiki";
	// A player has a page of the wiki.
	if (/^\/players\/[^/]+$/.test(path)) return "wiki";
	return SIMPLE[path] ?? null;
}

/** Whether an address is one of this document's screens. */
export const isAppUrl = (url: string): boolean => {
	try {
		const u = new URL(url, location.origin);
		return u.origin === location.origin && screenOf(u.pathname) !== null;
	} catch {
		return false;
	}
};

/** What the router needs of the map, set when the map is there. */
export const mapHooks: {
	alive: () => boolean;
	move: (href: string) => void;
} = { alive: () => false, move: () => {} };

/** The last address the map had before another screen covered it. */
let lastMapUrl: string | null = null;

/** The map tells the router where it is, so that coming back to it finds the view as it was left. */
export function rememberMapUrl(url: string) {
	lastMapUrl = url;
}

/**
 * The address to show for a link to the map. A bare link (the "← Map" button) goes back to where
 * the map was; an old link at `/` has its Leaflet zoom converted, as the server does on a load.
 */
export function mapTarget(
	pathname: string,
	search: string,
	hash: string,
	last: string | null,
): string {
	if (pathname.replace(/\/+$/, "") === "") {
		const query = upgradeLegacyQuery(search);
		if (query) return `${VIEWER_PATH}?${query}${hash}`;
		return last ?? VIEWER_PATH;
	}
	if (search === "" && last) return last;
	return `${pathname}${search}${hash}`;
}

/**
 * Shows an address without loading a page, when it is one of this document's screens; otherwise
 * it is loaded as usual. `replace` changes the current history entry instead of adding one.
 */
export function navigate(url: string, replace = false) {
	const u = new URL(url, location.href);
	if (u.origin !== location.origin || screenOf(u.pathname) === null) {
		if (replace) location.replace(url);
		else location.assign(url);
		return;
	}
	const now = here();
	if (screenOf(now.pathname) === "map")
		lastMapUrl = `${now.pathname}${now.search}`;
	const toMap = screenOf(u.pathname) === "map";
	const target = toMap
		? mapTarget(u.pathname, u.search, u.hash, lastMapUrl)
		: `${u.pathname}${u.search}${u.hash}`;
	if (replace) history.replaceState(null, "", target);
	else history.pushState(null, "", target);
	where.value = here();
	// A live map goes where the address says; a map that is not there yet starts there.
	if (toMap && mapHooks.alive()) mapHooks.move(target);
	if (!u.hash) window.scrollTo(0, 0);
}

/** A link's address, when it should be followed here: same site, one of the screens, a plain click. */
export function followableHref(
	a: Pick<HTMLAnchorElement, "href" | "target"> & {
		hasAttribute(name: string): boolean;
	},
	e: Pick<
		MouseEvent,
		| "defaultPrevented"
		| "button"
		| "metaKey"
		| "ctrlKey"
		| "shiftKey"
		| "altKey"
	>,
): string | null {
	if (e.defaultPrevented || e.button !== 0) return null;
	if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
	if ((a.target && a.target !== "_self") || a.hasAttribute("download"))
		return null;
	if (!isAppUrl(a.href)) return null;
	const u = new URL(a.href);
	return `${u.pathname}${u.search}${u.hash}`;
}

/** Starts following links and the back and forward buttons. Call once. */
export function startRouter() {
	window.addEventListener("popstate", () => {
		where.value = here();
		const now = here();
		if (screenOf(now.pathname) === "map" && mapHooks.alive())
			mapHooks.move(`${now.pathname}${now.search}`);
	});
	document.addEventListener("click", (e) => {
		const a = (e.target as Element | null)?.closest?.("a");
		if (!a) return;
		const href = followableHref(a, e);
		if (href === null) return;
		e.preventDefault();
		navigate(href);
	});
}
