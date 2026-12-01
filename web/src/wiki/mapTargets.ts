import type { PageLinkView } from "@blockmap/shared/pageLinks";
import type { Player } from "@blockmap/shared/players";
import { slugKey } from "@blockmap/shared/wiki";
import type {
	DirectiveFeature,
	FeaturesDirectiveData,
} from "@blockmap/shared/wikiApi";
import { api, attempt } from "../api";
import { setLayerPage, updateFeature } from "../layers";
import { fetchDirective } from "./dataDirectives";
import { reloadWiki } from "./live";
import { introduction } from "./objectPage";
import { type PageRef, pageInput } from "./pageLinks";

/** What a page is linked to on the map: features, a layer or a player. */
export type MapTarget =
	| { kind: "features"; features: DirectiveFeature[] }
	| { kind: "layer"; id: number; name: string }
	| { kind: "player"; player: Player };

/** The filter that finds features by name: the typed text as one phrase, so that no word reads as a field. */
export function nameFilter(text: string): string {
	const phrase = text.replace(/["\s]+/g, " ").trim();
	return phrase === "" ? "" : `"${phrase}"`;
}

/** The page a feature links to, when that is another page than `slug` (the one being linked). */
export function linksElsewhere(
	feature: Pick<DirectiveFeature, "page">,
	slug: string,
): PageLinkView | null {
	const page = feature.page;
	return page && slugKey(page.slug) !== slugKey(slug) ? page : null;
}

/**
 * Whether a feature has popup text that a page link would replace. A feature with no page link
 * shows the first paragraph of its popup as its summary, so a summary means there is text.
 */
export const hasPopupText = (
	feature: Pick<DirectiveFeature, "page" | "summary">,
): boolean => feature.page === null && feature.summary.trim() !== "";

/**
 * The text of a page made for a target: the sentence about a layer or a player, the popup text of
 * the one feature whose text is moved into the page, or nothing.
 */
export function newPageBody(
	target: MapTarget | null,
	popup: string | null,
): string {
	if (target?.kind === "layer") return introduction(target.name, "layer");
	if (target?.kind === "player")
		return introduction(target.player.name, "player");
	return popup ?? "";
}

/** What a target is, for a message: "3 features", "the layer Bases", "Alex". */
export function targetLabel(target: MapTarget): string {
	if (target.kind === "layer") return `the layer ${target.name}`;
	if (target.kind === "player") return target.player.name;
	const n = target.features.length;
	return n === 1 ? "1 feature" : `${n} features`;
}

/** Features whose name matches the typed text, with the page each links to. */
export function searchFeatures(
	text: string,
	signal: AbortSignal,
): Promise<FeaturesDirectiveData> {
	return fetchDirective(
		"features",
		{ filter: nameFilter(text), columns: "name,layer,coordinates" },
		signal,
	) as Promise<FeaturesDirectiveData>;
}

/** The newest revision of a feature (what an edit is based on) and its popup text. */
export async function featureState(
	id: number,
): Promise<
	{ ok: true; revisionId: number; popup: string } | { ok: false; error: string }
> {
	const res = await attempt(() =>
		api.api.features[":id"].history.$get({
			param: { id: String(id) },
			query: { limit: "1" },
		}),
	);
	if (!res.ok) return { ok: false, error: res.error };
	const newest = res.body.history[0];
	if (!newest) return { ok: false, error: "The feature has no history." };
	return { ok: true, revisionId: newest.revisionId, popup: newest.popup };
}

/**
 * Links the target to a page, all of it: every feature, or the layer or the player. Returns what
 * could not be linked, as messages; none when it all worked. The wiki reloads either way.
 */
export async function linkMapTarget(
	target: MapTarget,
	page: PageRef,
): Promise<string[]> {
	const link = pageInput(page);
	const problems: string[] = [];
	if (target.kind === "features") {
		for (const f of target.features) {
			const state = await featureState(f.id);
			if (!state.ok) {
				problems.push(`“${f.name}”: ${state.error}`);
				continue;
			}
			const res = await updateFeature(f.id, { page: link }, state.revisionId);
			if (!res.saved)
				problems.push(
					res.pageIssue ??
						(res.conflict
							? `“${f.name}” changed meanwhile. Try again.`
							: `“${f.name}” could not be linked.`),
				);
		}
	} else if (target.kind === "layer") {
		const res = await setLayerPage(target.id, link);
		if (!res.saved)
			problems.push(
				res.pageIssue ?? `The layer ${target.name} could not be linked.`,
			);
	} else {
		const res = await attempt(() =>
			api.api.players[":id"].$patch({
				param: { id: String(target.player.id) },
				json: { page: link },
			}),
		);
		if (!res.ok) problems.push(res.error);
	}
	reloadWiki();
	return problems;
}
