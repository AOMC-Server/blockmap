import type { ErrorBody } from "@aomc-server/block-ui/errors";
import { moveItem } from "@aomc-server/block-ui/reorder";
import type {
	CreateLayer,
	FeatureInput,
	UpdateLayer,
} from "@blockmap/shared/features";
import type { PageLinkInput } from "@blockmap/shared/pageLinks";
import { api, attempt, ok, type Res, run, showNotice } from "./api";
import { dimSlug, layersData, rev } from "./state";
import { type PageSave, pageIssueOf } from "./wiki/pageLinks";

let loadSeq = 0;

/** Loads the layers of the current dimension, as of the current revision. */
export async function loadLayers(): Promise<void> {
	const dim = dimSlug.value;
	if (!dim) {
		loadSeq++;
		layersData.value = [];
		return;
	}
	const at = rev.value;
	const seq = ++loadSeq;
	const result = await attempt(() =>
		api.api.layers.$get({
			query: { dim, ...(at === null ? {} : { at: String(at) }) },
		}),
	);
	// A newer load may have been started while this one was in flight; the last one wins.
	if (seq !== loadSeq) return;
	if (result.ok)
		layersData.value = result.body.layers as typeof layersData.value;
	else showNotice(`Failed to load layers: ${result.error}`, "error");
}

export const mutate = <R extends Res>(call: () => Promise<R>) =>
	run(call, loadLayers);
export const mutateOk = (call: () => Promise<Res>) => ok(call, loadLayers);

export async function createLayer(
	input: Omit<CreateLayer, "dimension" | "style"> &
		Partial<Pick<CreateLayer, "style">>,
) {
	const dimension = dimSlug.value;
	if (!dimension) return null;
	const out = await mutate(() =>
		api.api.layers.$post({ json: { ...input, dimension } }),
	);
	return out?.layer ?? null;
}

export function updateLayer(id: number, patch: UpdateLayer) {
	return mutateOk(() =>
		api.api.layers[":id"].$patch({ param: { id: String(id) }, json: patch }),
	);
}

export function deleteLayer(id: number) {
	return mutateOk(() =>
		api.api.layers[":id"].$delete({ param: { id: String(id) } }),
	);
}

/** A refused save: the problem with the page link goes back to the caller, anything else is told to the user. */
function refusal(res: {
	error: string;
	detail: ErrorBody | null;
}): Extract<PageSave, { saved: false }> {
	const pageIssue = pageIssueOf(res.detail);
	if (pageIssue === null) showNotice(res.error, "error");
	return { saved: false, pageIssue };
}

export async function createFeature(
	layerId: number,
	input: FeatureInput,
): Promise<PageSave> {
	const res = await attempt(() =>
		api.api.layers[":id"].features.$post({
			param: { id: String(layerId) },
			json: input,
		}),
	);
	if (!res.ok) return refusal(res);
	await loadLayers();
	return { saved: true };
}

export function addFeatureToLayer(featureId: number, layerId: number) {
	return mutate(() =>
		api.api.features[":id"].layers[":layerId"].$put({
			param: { id: String(featureId), layerId: String(layerId) },
		}),
	);
}

export function removeFeatureFromLayer(featureId: number, layerId: number) {
	return mutateOk(() =>
		api.api.features[":id"].layers[":layerId"].$delete({
			param: { id: String(featureId), layerId: String(layerId) },
		}),
	);
}

export type FeatureUpdate =
	| { saved: true }
	| {
			saved: false;
			conflict: { revisionId: number } | null;
			pageIssue: string | null;
	  };

/**
 * Saves changes to a feature made on top of `baseRevisionId`. If someone changed it meanwhile
 * the layers are reloaded and the revision that is current now is returned, so the caller can
 * keep what the user typed and let them save again on top of it.
 */
export async function updateFeature(
	id: number,
	patch: Partial<FeatureInput> & { layerId?: number },
	baseRevisionId: number | undefined,
): Promise<FeatureUpdate> {
	const res = await attempt(() =>
		api.api.features[":id"].$patch({
			param: { id: String(id) },
			json: { ...patch, baseRevisionId },
		}),
	);
	if (res.ok) {
		await loadLayers();
		return { saved: true };
	}
	if (res.status === 409) {
		await loadLayers();
		const current = (res.detail as { feature?: { revisionId?: number } } | null)
			?.feature?.revisionId;
		showNotice(
			"Someone else edited this feature while you were working. The map has been updated; click Save again to overwrite with your changes.",
			"error",
		);
		return {
			saved: false,
			conflict: current === undefined ? null : { revisionId: current },
			pageIssue: null,
		};
	}
	return { ...refusal(res), conflict: null };
}

/** Links a layer to a wiki page, or removes the link with null. */
export async function setLayerPage(
	id: number,
	page: PageLinkInput | null,
): Promise<PageSave> {
	const res = await attempt(() =>
		api.api.layers[":id"].$patch({ param: { id: String(id) }, json: { page } }),
	);
	if (!res.ok) return refusal(res);
	await loadLayers();
	return { saved: true };
}

/**
 * Moves a feature to the end of another layer of the dimension, or to `index` among its features.
 * `baseRevisionId` is the revision the user saw, so that a change made meanwhile is not lost.
 */
export async function moveFeature(
	id: number,
	layerId: number,
	baseRevisionId: number,
	index: number | null = null,
) {
	const out = await updateFeature(id, { layerId }, baseRevisionId);
	if (!out.saved) return false;
	if (index !== null) {
		const ids =
			layersData.value
				.find((l) => l.id === layerId)
				?.features.filter((f) => f.layerId === layerId)
				.map((f) => f.id) ?? [];
		const last = ids.indexOf(id);
		if (last >= 0 && index < last)
			await reorderFeatures(layerId, moveItem(ids, last, index));
	}
	return true;
}

/** Deletes a feature; if the server refuses because it changed, the layers are reloaded to show the current state. */
export async function deleteFeature(id: number) {
	const res = await attempt(() =>
		api.api.features[":id"].$delete({ param: { id: String(id) } }),
	);
	if (res.ok) {
		await loadLayers();
		return true;
	}
	showNotice(res.error, "error");
	if (res.status === 409 || res.status === 404) await loadLayers();
	return false;
}

export function importFeatures(
	layerId: number,
	items: FeatureInput[],
	replace: boolean,
) {
	return mutate(() =>
		api.api.layers[":id"].import.$post({
			param: { id: String(layerId) },
			query: replace ? { replace: "1" } : {},
			json: items,
		}),
	);
}

/** Moves the layers of the dimension into the given order. The list shows it at once; a failure restores the real order. */
export async function reorderLayers(ids: number[]) {
	const dimension = dimSlug.value;
	if (!dimension) return;
	const byId = new Map(layersData.value.map((l) => [l.id, l]));
	layersData.value = ids.flatMap((id) => byId.get(id) ?? []);
	const out = await run(() =>
		api.api.layers.reorder.$post({ json: { dimension, ids } }),
	);
	if (!out) await loadLayers();
}

/** Moves the features of a layer into the given order, like `reorderLayers`. */
export async function reorderFeatures(layerId: number, ids: number[]) {
	layersData.value = layersData.value.map((l) => {
		if (l.id !== layerId) return l;
		const home = l.features.filter((f) => f.layerId === layerId);
		const linked = l.features.filter((f) => f.layerId !== layerId);
		const byId = new Map(home.map((f) => [f.id, f]));
		return {
			...l,
			features: [...ids.flatMap((id) => byId.get(id) ?? []), ...linked],
		};
	});
	const out = await run(() =>
		api.api.layers[":id"].features.reorder.$post({
			param: { id: String(layerId) },
			json: { ids },
		}),
	);
	if (!out) await loadLayers();
}
