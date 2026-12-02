import { MAX_TITLE } from "./limits";

const FORBIDDEN = /[[\]|#/]/;
const CONTROL = /\p{Cc}/u;
const SPECIAL = /^special:/i;

/** Titles of players' pages: `Player:<name>`. Only a player's own page has one. */
export const PLAYER_PREFIX = "Player:";
const PLAYER = /^player:/i;

/**
 * `Player:Name?uuid=…` as written in a link: who it is, whatever the name says now. The UUID may
 * be written with or without dashes; it comes back dashed and lowercase.
 */
const UUID_SUFFIX =
	/\?uuid=([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})\s*$/i;

/** A link target with its `?uuid=…` taken off, when it is a player's page; the target as given otherwise. */
export function splitPlayerUuid(target: string): {
	title: string;
	uuid: string | null;
} {
	const m = UUID_SUFFIX.exec(target);
	const rest = m ? target.slice(0, m.index) : target;
	if (!m || !PLAYER.test(rest.trim())) return { title: target, uuid: null };
	const hex = (m[1] ?? "").replaceAll("-", "").toLowerCase();
	const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	return { title: rest, uuid };
}

/** The key a link to a player's page is looked up by: the slug, with the UUID when it has one. */
export const linkKey = (slug: string, uuid?: string | null): string =>
	uuid ? `${slug}?uuid=${uuid}` : slug;

/** Whether a title is in the players' namespace. */
export const isPlayerTitle = (title: string): boolean =>
	PLAYER.test(normalizeTitle(title));

/** The title of a player's page. */
export const playerTitle = (name: string): string => `${PLAYER_PREFIX}${name}`;

/**
 * Why a title can't be used, or null if it can. Callers trim first. `player` allows a title in the
 * players' namespace, which only the server gives (a player's own page).
 */
export function titleError(
	title: string,
	opts: { player?: boolean } = {},
): string | null {
	if (title.trim() === "") return "The title is empty.";
	if (title !== title.trim()) {
		return "The title has spaces at the start or end.";
	}
	if (title.length > MAX_TITLE) {
		return `The title is longer than ${MAX_TITLE} characters.`;
	}
	if (FORBIDDEN.test(title)) {
		return "The title can't contain [ ] | # or /.";
	}
	if (CONTROL.test(title)) {
		return "The title can't contain control characters.";
	}
	if (SPECIAL.test(normalizeTitle(title))) {
		return "Titles starting with “Special:” are reserved.";
	}
	if (!opts.player && isPlayerTitle(title)) {
		return "Titles starting with “Player:” are players' own pages: open the player to write theirs.";
	}
	return null;
}

/** Trims, turns runs of whitespace and underscores into one space, uppercases the first letter. */
export function normalizeTitle(title: string): string {
	const t = title.replace(/[\s_]+/g, " ").trim();
	if (t === "") return t;
	const first = String.fromCodePoint(t.codePointAt(0)!);
	return first.toUpperCase() + t.slice(first.length);
}

export function slugOf(title: string): string {
	return normalizeTitle(title).replaceAll(" ", "_");
}

/** The slug must already be decoded. */
export function titleOfSlug(slug: string): string {
	return slug.replaceAll("_", " ");
}

/** Slugs with the same key are the same page. */
export function slugKey(slug: string): string {
	return slug.normalize("NFC").toLowerCase();
}

export function pageUrl(slug: string, section?: string | null): string {
	const path = encodeURIComponent(slug).replaceAll("%3A", ":");
	return `/wiki/${path}${section ? `#${encodeURIComponent(section)}` : ""}`;
}
