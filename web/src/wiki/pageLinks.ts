import type { ErrorBody } from "@aomc-server/block-ui/errors";
import type { PageLinkInput, PageLinkView } from "@blockmap/shared/pageLinks";
import type { Section } from "@blockmap/shared/wiki";
import type { Content, Root } from "./mdast";

/**
 * A page a feature, layer or player links to, and the section of it (null for the whole page).
 * `deleted`: the page was deleted, so the link has to be changed before it can be saved.
 */
export type PageRef = {
	slug: string;
	title: string;
	section: string | null;
	deleted?: boolean;
};

/** What saving a page link came to: `pageIssue` is the server's message about the link when that was the refusal. */
export type PageSave =
	| { saved: true }
	| { saved: false; pageIssue: string | null };

export function pageRefOf(
	view: (Pick<PageLinkView, "slug" | "title"> & { deleted?: boolean }) | null,
	section: string | null,
): PageRef | null {
	if (!view) return null;
	return {
		slug: view.slug,
		title: view.title,
		section,
		...(view.deleted ? { deleted: true } : {}),
	};
}

export const pageInput = (ref: PageRef | null): PageLinkInput | null =>
	ref ? { slug: ref.slug, section: ref.section } : null;

export function samePageRef(a: PageRef | null, b: PageRef | null): boolean {
	if (a === null || b === null) return a === b;
	return a.slug === b.slug && a.section === b.section;
}

/** The message of the validation issue about the page link, if the refusal has one. */
export function pageIssueOf(detail: ErrorBody | null): string | null {
	const issue = detail?.issues?.find((i) => i.path?.[0] === "page");
	return issue ? issue.message : null;
}

export type SectionChoice = { anchor: string; label: string };

/**
 * The sections a link can name, as choices labelled by their headings and indented by depth. A
 * section that the link names but the page no longer has is kept, so the user can see it.
 */
export function sectionChoices(
	sections: readonly Section[],
	current: string | null,
): SectionChoice[] {
	const out = sections.map((s) => ({
		anchor: s.anchor,
		label: `${"\u00a0\u00a0".repeat(Math.max(0, s.depth - 2))}${s.title || s.anchor}`,
	}));
	if (current !== null && !sections.some((s) => s.anchor === current))
		out.push({ anchor: current, label: `${current} (not in the page)` });
	return out;
}

/**
 * The part of a page that a section link shows: its heading and everything under it, up to the
 * next heading of the same or a higher level. Null when the page has no such heading.
 */
export function sectionTree(tree: Root, anchor: string): Root | null {
	const nodes: Content[] = tree.children;
	const at = nodes.findIndex(
		(n) => n.type === "heading" && n.data?.id === anchor,
	);
	const heading = nodes[at];
	if (heading?.type !== "heading") return null;
	let end = nodes.findIndex(
		(n, i) => i > at && n.type === "heading" && n.depth <= heading.depth,
	);
	if (end < 0) end = nodes.length;
	return { ...tree, children: nodes.slice(at, end) };
}
