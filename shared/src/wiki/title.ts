import { MAX_TITLE } from "./limits";

const FORBIDDEN = /[[\]|#/]/;
const CONTROL = /\p{Cc}/u;
const SPECIAL = /^special:/i;

/** Why a title can't be used, or null if it can. Callers trim first. */
export function titleError(title: string): string | null {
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
