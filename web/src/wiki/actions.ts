import { titleOfSlug } from "@blockmap/shared/wiki";
import type { WikiPage, WikiRevision } from "@blockmap/shared/wikiApi";
import { api, attempt, showNotice } from "../api";
import { reloadWiki } from "./live";

const CHANGED =
	"The page changed meanwhile. Look at its latest version, then try again.";

/**
 * A new page with this title, with no text yet; or, when a live page already has the title, that
 * page. Returns the page to link to.
 */
export async function createOrFindPage(
	title: string,
): Promise<
	| { ok: true; slug: string; title: string; created: boolean }
	| { ok: false; error: string }
> {
	const res = await attempt(() =>
		api.api.wiki.pages.$post({ json: { title, body: "" } }),
	);
	if (res.ok) {
		reloadWiki();
		return {
			ok: true,
			slug: res.body.slug,
			title: res.body.title,
			created: true,
		};
	}
	const taken = res.detail as { reason?: unknown; slug?: unknown } | null;
	if (
		res.status === 409 &&
		taken?.reason === "title_taken" &&
		typeof taken.slug === "string"
	)
		return {
			ok: true,
			slug: taken.slug,
			title: titleOfSlug(taken.slug),
			created: false,
		};
	return { ok: false, error: res.error };
}

/** Brings a deleted page back (its creator or a moderator). */
export async function restorePage(slug: string): Promise<WikiPage | null> {
	const res = await attempt(() =>
		api.api.wiki.pages[":slug"].restore.$post({
			param: { slug },
			json: { comment: "" },
		}),
	);
	if (!res.ok) {
		showNotice(res.error, "error");
		return null;
	}
	showNotice("The page is restored.");
	reloadWiki();
	return res.body;
}

/** Deletes a page (its creator or a moderator). The page's history stays. */
export async function deletePage(
	slug: string,
	comment: string,
): Promise<boolean> {
	const res = await attempt(() =>
		api.api.wiki.pages[":slug"].$delete({ param: { slug }, json: { comment } }),
	);
	if (!res.ok) {
		showNotice(res.error, "error");
		return false;
	}
	showNotice("The page is deleted.");
	reloadWiki();
	return true;
}

/** Sets the front page, or clears it with null (owners). */
export async function setHomePage(slug: string | null): Promise<boolean> {
	const res = await attempt(() => api.api.wiki.home.$put({ json: { slug } }));
	if (!res.ok) {
		showNotice(res.error, "error");
		return false;
	}
	showNotice(
		slug ? "This is now the front page." : "The front page is cleared.",
	);
	reloadWiki();
	return true;
}

/** Saves the content of an old revision as the newest one (W7.5). */
export async function revertPage(
	page: WikiPage,
	rev: WikiRevision,
): Promise<WikiPage | null> {
	const res = await attempt(() =>
		api.api.wiki.pages[":slug"].$put({
			param: { slug: page.slug },
			json: {
				baseRevisionId: page.revisionId,
				title: rev.title,
				body: rev.body,
				comment: `Revert to revision ${rev.id}`,
			},
		}),
	);
	if (!res.ok) {
		showNotice(res.status === 409 ? CHANGED : res.error, "error");
		reloadWiki();
		return null;
	}
	showNotice(`Reverted to revision ${rev.id}.`);
	reloadWiki();
	return res.body;
}
