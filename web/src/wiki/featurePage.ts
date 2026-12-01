import { slugOf, titleError } from "@blockmap/shared/wiki";
import { api, attempt, showNotice } from "../api";
import { loadLayers } from "../layers";
import { navigate } from "./navigation";
import { pageHref } from "./route";

/**
 * "Create wiki page" on a feature (W5.5): the server makes a page with the feature's short text as
 * its first paragraph and links the feature to it, in one step. The page's editor then opens, at
 * /wiki/<slug>/edit. The title is asked for first, as the feature's name; a title that is taken
 * or not allowed is asked for again. Returns false when nothing was created.
 */
export async function createPageForFeature(
	featureId: number,
	name: string,
): Promise<boolean> {
	let title = name.trim();
	for (;;) {
		const typed = window.prompt("Title of the new page", title);
		if (typed === null) return false;
		title = typed.trim();
		const problem = titleError(title);
		if (problem) {
			showNotice(problem, "error");
			continue;
		}
		const res = await attempt(() =>
			api.api.features[":id"].page.$post({
				param: { id: String(featureId) },
				json: { title },
			}),
		);
		if (res.ok) {
			navigate(pageHref(slugOf(title), "edit"));
			return true;
		}
		if (res.detail?.reason === "title_taken") {
			showNotice(`There is already a page called “${title}”.`, "error");
			continue;
		}
		showNotice(res.error, "error");
		if (res.status === 409) await loadLayers();
		return false;
	}
}
