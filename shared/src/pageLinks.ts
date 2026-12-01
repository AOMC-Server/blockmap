import * as z from "zod/mini";
import { MAX_TITLE } from "./wiki/limits";

/** Longest section (a heading's anchor) that a page link can name. */
export const MAX_SECTION = 200;

/**
 * A link from a feature, layer or player to a wiki page: the page's title or slug (an old name
 * works) and, optionally, one of its sections.
 */
export const pageLinkSchema = z.object({
	slug: z
		.string()
		.check(
			z.trim(),
			z.minLength(1),
			z.maxLength(MAX_TITLE),
			z.describe("Title or slug of the wiki page; an old name works"),
		),
	section: z
		._default(
			z.nullable(z.string().check(z.trim(), z.maxLength(MAX_SECTION))),
			null,
		)
		.check(
			z.describe(
				"Anchor of a heading in the page (the section to link to), or `null` for the whole page. If the heading no longer exists, the link shows the whole page",
			),
		),
});
export type PageLinkInput = z.infer<typeof pageLinkSchema>;

/**
 * A wiki page as a feature, layer or player shows its link to it. A deleted page still has its link
 * (so the map can say so): its title and slug are those it had, with no section and no summary.
 */
export type PageLinkView = {
	id: number;
	/** The page's current slug. */
	slug: string;
	title: string;
	/** The section the link names if it exists, else null (the whole page). */
	section: string | null;
	/** Markdown source: the first paragraph of the section, or of the page. */
	summary: string;
	deleted: boolean;
};
