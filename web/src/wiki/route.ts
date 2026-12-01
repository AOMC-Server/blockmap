/** The addresses of the wiki: `/wiki`, `/wiki/<slug>[/edit|/history]`, `/wiki/Special:<name>`. Pure, so it can be tested. */

export const SPECIAL_PAGES = [
	"AllPages",
	"RecentChanges",
	"MissingPages",
	"Tags",
	"Search",
	"Help",
] as const;

export type SpecialName = (typeof SPECIAL_PAGES)[number];

export type PageView = "view" | "edit" | "history";

export type WikiRoute =
	| { kind: "home" }
	| {
			kind: "page";
			slug: string;
			view: PageView;
			/** `?oldid=` on the page view: an old revision. */
			oldid: number | null;
			/** `?diff=a,b` on the history: two revisions to compare, older first. */
			diff: [number, number] | null;
			/** `?uuid=` on a player's page (`Player:<name>`): who it is, whatever the name says. */
			uuid: string | null;
	  }
	| {
			kind: "special";
			name: SpecialName;
			/** `Special:Tags/<tag>`. */
			tag: string | null;
			/** `Special:Search?q=`. */
			query: string;
	  }
	/** `/players/<id or UUID>`: a player, whose page is the wiki page about them. */
	| { kind: "player"; key: string }
	| { kind: "unknown" };

const SPECIAL = /^special:(.*)$/i;
const WIKI_PREFIX = "/wiki";

function decode(text: string): string | null {
	try {
		return decodeURIComponent(text);
	} catch {
		return null;
	}
}

function positiveInt(text: string | null): number | null {
	if (text === null || !/^\d{1,15}$/.test(text)) return null;
	const n = Number(text);
	return n > 0 ? n : null;
}

function parseDiff(text: string | null): [number, number] | null {
	const m = /^(\d{1,15}),(\d{1,15})$/.exec(text ?? "");
	if (!m) return null;
	const a = positiveInt(m[1] ?? null);
	const b = positiveInt(m[2] ?? null);
	if (a === null || b === null || a === b) return null;
	return a < b ? [a, b] : [b, a];
}

/** The wiki route of a location, or null when the path is not under /wiki. */
export function parseWikiRoute(
	pathname: string,
	search: string,
): WikiRoute | null {
	const path = pathname.replace(/\/+$/, "");
	const player = /^\/players\/([^/]+)$/.exec(path);
	if (player) {
		const key = decode(player[1]!);
		return key ? { kind: "player", key } : { kind: "unknown" };
	}
	if (path !== WIKI_PREFIX && !path.startsWith(`${WIKI_PREFIX}/`)) return null;
	const rest = path.slice(WIKI_PREFIX.length + 1);
	if (rest === "") return { kind: "home" };

	const raw = rest.split("/");
	const parts: string[] = [];
	for (const part of raw) {
		const text = decode(part);
		if (text === null) return { kind: "unknown" };
		parts.push(text);
	}
	const [first = "", second, ...more] = parts;
	const params = new URLSearchParams(search);

	const special = SPECIAL.exec(first);
	if (special) {
		const name = SPECIAL_PAGES.find(
			(n) => n.toLowerCase() === (special[1] ?? "").toLowerCase(),
		);
		if (!name || more.length > 0) return { kind: "unknown" };
		if (second !== undefined && name !== "Tags") return { kind: "unknown" };
		return {
			kind: "special",
			name,
			tag: name === "Tags" && second ? second : null,
			query: name === "Search" ? (params.get("q") ?? "") : "",
		};
	}

	const slug = first.trim();
	if (slug === "" || more.length > 0) return { kind: "unknown" };
	const view =
		second === undefined
			? "view"
			: second === "edit" || second === "history"
				? second
				: null;
	if (view === null) return { kind: "unknown" };
	return {
		kind: "page",
		slug,
		view,
		oldid: view === "view" ? positiveInt(params.get("oldid")) : null,
		diff: view === "history" ? parseDiff(params.get("diff")) : null,
		uuid: params.get("uuid"),
	};
}

/** The address of a player's page: `Player:<name>`, with the UUID that keeps it theirs. */
export function playerHref(
	player: { name: string; uuid: string },
	view: PageView = "view",
): string {
	const base = pageHref(`Player:${player.name}`, view);
	return `${base}${base.includes("?") ? "&" : "?"}uuid=${player.uuid}`;
}

/** A slug in a path: the characters encoded, the colon kept (it is common in `Special:`). */
export const encodeSlug = (slug: string) =>
	encodeURIComponent(slug).replaceAll("%3A", ":");

export function pageHref(
	slug: string,
	view: PageView = "view",
	opts: { oldid?: number | null; diff?: [number, number] | null } = {},
): string {
	const base = `${WIKI_PREFIX}/${encodeSlug(slug)}${view === "view" ? "" : `/${view}`}`;
	const query = new URLSearchParams();
	if (view === "view" && opts.oldid) query.set("oldid", String(opts.oldid));
	if (view === "history" && opts.diff)
		query.set("diff", `${opts.diff[0]},${opts.diff[1]}`);
	const text = query.toString();
	return text ? `${base}?${text}` : base;
}

export function specialHref(
	name: SpecialName,
	opts: { tag?: string; query?: string } = {},
): string {
	if (name === "Tags" && opts.tag)
		return `${WIKI_PREFIX}/Special:Tags/${encodeURIComponent(opts.tag)}`;
	const base = `${WIKI_PREFIX}/Special:${name}`;
	if (name === "Search" && opts.query)
		return `${base}?${new URLSearchParams({ q: opts.query })}`;
	return base;
}

export const WIKI_HOME = WIKI_PREFIX;

/** Whether a URL leads into the wiki (so it can be followed without a page load). */
export const isWikiUrl = (url: string): boolean =>
	/^\/wiki(?:[/?#]|$)/.test(url) ||
	/^\/players\/[^/?#]+\/?(?:[?#]|$)/.test(url);

/**
 * The page filter that finds the pages with a tag. A tag with spaces or quotes is quoted, as the
 * filter language reads them.
 */
export function tagFilter(tag: string): string {
	return /^[^\s"]+$/.test(tag)
		? `tags:${tag}`
		: `tags:"${tag.replaceAll('"', "")}"`;
}
