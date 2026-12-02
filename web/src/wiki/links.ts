import { VIEWER_PATH } from "@blockmap/shared/legacyLink";
import { slugKey, slugOf, splitPlayerUuid } from "@blockmap/shared/wiki";

/**
 * Where a link in wiki markup leads.
 * - `wiki`: a page, `/wiki/<slug>[#section]`. An empty slug is the page the link is on (`#section`).
 * - `map`: a map view (`/?dim=…`, the viewer path) or a short link (`/s/<code>`); `url` is path, query and hash.
 * - `app`: any other path of this application (players, files, the wiki's special pages and editor, …).
 * - `external`: http(s) elsewhere.
 * - `invalid`: not a link to follow (javascript:, data:, mailto:, a relative path, …).
 */
export type LinkTarget =
	| {
			kind: "wiki";
			slug: string;
			section: string | null;
			/** For a player's page: who it is, from `?uuid=`; no lookup is needed to show it. */
			uuid?: string;
	  }
	| { kind: "map"; url: string }
	| { kind: "app"; path: string }
	| { kind: "external"; href: string }
	| { kind: "invalid" };

export type InternalLinkTarget = Extract<
	LinkTarget,
	{ kind: "wiki" | "map" | "app" }
>;

const INVALID: LinkTarget = { kind: "invalid" };
const SHORT_LINK = /^\/s\/[0-9A-Za-z]{1,32}\/?$/;
const VIEWER_NO_SLASH = VIEWER_PATH.replace(/\/$/, "");

function hasControl(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c < 0x20 || c === 0x7f) return true;
	}
	return false;
}

/** Only what starts like a path, a fragment or an absolute URL is a link; "foo" is not guessed at. */
function resolve(href: string, origin: string): URL | null {
	const text = href.trim();
	if (text === "" || hasControl(text)) return null;
	const absolute = /^[a-z][a-z0-9+.-]*:/i.test(text);
	if (!absolute && !/^[/#]/.test(text)) return null;
	try {
		return new URL(text, origin);
	} catch {
		return null;
	}
}

function originOf(origin: string): string | null {
	try {
		return new URL(origin).origin;
	} catch {
		return null;
	}
}

function decode(text: string): string | null {
	try {
		return decodeURIComponent(text);
	} catch {
		return null;
	}
}

function wikiTarget(u: URL): LinkTarget | null {
	const m = /^\/wiki\/([^/]+)\/?$/.exec(u.pathname);
	if (!m) return null;
	const decoded = decode(m[1] as string);
	if (decoded === null) return INVALID;
	const slug = slugOf(decoded);
	if (slug === "") return INVALID;
	if (slugKey(slug).startsWith("special:")) return null;
	const hash = u.hash.slice(1);
	const section = hash === "" ? null : decode(hash);
	if (hash !== "" && section === null) return INVALID;
	const target: LinkTarget = {
		kind: "wiki",
		slug,
		section: section === "" ? null : section,
	};
	const { uuid } = splitPlayerUuid(`${slug}${u.search}`);
	return uuid ? { ...target, uuid } : target;
}

export function classifyLink(href: string, origin: string): LinkTarget {
	const here = originOf(origin);
	if (here === null) return INVALID;
	const u = resolve(href, origin);
	if (!u) return INVALID;
	if (href.trim().startsWith("#")) {
		const section = decode(u.hash.slice(1));
		return section ? { kind: "wiki", slug: "", section } : INVALID;
	}
	if (u.origin !== here) {
		return u.protocol === "http:" || u.protocol === "https:"
			? { kind: "external", href: u.href }
			: INVALID;
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return INVALID;

	const wiki = wikiTarget(u);
	if (wiki) return wiki;
	const rest = `${u.pathname}${u.search}${u.hash}`;
	if (
		u.pathname === "/" ||
		u.pathname === VIEWER_PATH ||
		u.pathname === VIEWER_NO_SLASH ||
		SHORT_LINK.test(u.pathname)
	) {
		return { kind: "map", url: rest };
	}
	return { kind: "app", path: rest };
}

/** The address a link target leads to, for an `href`. A same-page link is just its fragment. */
export function targetHref(target: InternalLinkTarget): string {
	switch (target.kind) {
		case "wiki": {
			const hash = target.section
				? `#${encodeURIComponent(target.section)}`
				: "";
			if (target.slug === "") return hash || "#";
			const path = encodeURIComponent(target.slug).replaceAll("%3A", ":");
			const query = target.uuid ? `?uuid=${target.uuid}` : "";
			return `/wiki/${path}${query}${hash}`;
		}
		case "map":
			return target.url;
		case "app":
			return target.path;
	}
}

/**
 * Images must come from the file library (W4.11): a same-origin `/files/<folders>/<name>` path,
 * which may carry a `?key=` share key. Folders (trailing slash) and the library itself are not images.
 */
export function isLibraryImage(src: string, origin: string): boolean {
	const here = originOf(origin);
	if (here === null) return false;
	const u = resolve(src, origin);
	if (!u || u.origin !== here) return false;
	if (u.protocol !== "http:" && u.protocol !== "https:") return false;
	if (!u.pathname.startsWith("/files/")) return false;
	const names = u.pathname.slice("/files/".length);
	return names !== "" && !names.endsWith("/");
}

/** The path and query an allowed library image is loaded from (always relative to this origin). */
export function libraryImageSrc(src: string, origin: string): string | null {
	if (!isLibraryImage(src, origin)) return null;
	const u = new URL(src.trim(), origin);
	return `${u.pathname}${u.search}`;
}
