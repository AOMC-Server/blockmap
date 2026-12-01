import { titleError, titleOfSlug } from "@blockmap/shared/wiki";
import { api, attempt } from "../api";
import { reloadWiki } from "./live";
import type { PageRef } from "./pageLinks";

export type ObjectPage =
	| { ok: true; page: PageRef }
	| { ok: false; error: string | null };

/** Markdown with the characters that would change how a name reads taken out of its way. */
const escapeMarkdown = (text: string) =>
	text.replace(/[\\`*_[\]<>#|~]/g, "\\$&");

/** The first sentence of the page made for a layer or a player: what it is, on this map. */
export const introduction = (name: string, kind: "layer" | "player") =>
	`${escapeMarkdown(name)} is a ${kind} on the map.`;

/**
 * A new page titled `title` with `body` as its text, to be linked to a layer or a player. A live
 * page that has the title is not replaced: the user is asked whether to link that one instead.
 * `error: null` means that they said no.
 */
export async function createObjectPage(
	title: string,
	body: string,
): Promise<ObjectPage> {
	const problem = titleError(title);
	if (problem) return { ok: false, error: problem };
	const res = await attempt(() =>
		api.api.wiki.pages.$post({ json: { title, body } }),
	);
	if (res.ok) {
		reloadWiki();
		return {
			ok: true,
			page: { slug: res.body.slug, title: res.body.title, section: null },
		};
	}
	const taken = res.detail as { reason?: unknown; slug?: unknown } | null;
	if (
		res.status === 409 &&
		taken?.reason === "title_taken" &&
		typeof taken.slug === "string"
	) {
		const existing = titleOfSlug(taken.slug);
		if (
			!window.confirm(
				`There is already a page called “${existing}”. Link that page instead?`,
			)
		)
			return { ok: false, error: null };
		return {
			ok: true,
			page: { slug: taken.slug, title: existing, section: null },
		};
	}
	return { ok: false, error: res.error };
}
