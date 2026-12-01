import { type AsyncState, useAsync } from "@aomc-server/block-ui/hooks";
import { VIEWER_PATH } from "@blockmap/shared/legacyLink";
import type {
	FeaturesDirectiveData,
	MapDirectiveData,
	WikiLinked,
} from "@blockmap/shared/wikiApi";
import { useEffect } from "preact/hooks";
import { api, attempt } from "../api";
import { subscribe } from "../events";
import { currentMap } from "../state";
import { useDirectiveData, useDirectiveLoader } from "./dataDirectives";
import { pageFilter } from "./directiveRequests";
import { wikiTick } from "./live";

export type Layer = { id: number; name: string; color: string };

/** What the map has of a page: what links to it, and the picture and view of those features. */
export type OnMap = {
	linked: AsyncState<WikiLinked>;
	/** The layer of each linked feature, by feature id. */
	layerOf: ReadonlyMap<number, Layer>;
	/** The map's picture of the linked features, framed on them; null while unknown or with none. */
	view: MapDirectiveData | null;
	/** The map framed on the linked features, with the page open beside it. */
	mapHref: string;
};

/**
 * What links to the page, as the viewer may see it. Reloaded when the wiki changes, and when a
 * dimension's layers do (a feature may have moved or been unlinked).
 */
export function useLinked(
	slug: string,
	enabled = true,
): AsyncState<WikiLinked> {
	const state = useAsync<WikiLinked>(
		enabled
			? async (signal) => {
					const res = await attempt(() =>
						api.api.wiki.pages[":slug"].linked.$get(
							{ param: { slug } },
							{ init: { signal } },
						),
					);
					if (!res.ok) throw new Error(res.error);
					return res.body;
				}
			: null,
		[slug, enabled],
		{ refresh: wikiTick },
	);
	const { reload } = state;
	const dimensionIds = (currentMap.value?.dimensions ?? [])
		.map((d) => d.id)
		.join(",");
	useEffect(() => {
		const ids = dimensionIds === "" ? [] : dimensionIds.split(",").map(Number);
		const offs = ids.map((id) => {
			// The first event is the layers' current state, which is what was loaded.
			let first = true;
			return subscribe(`layers:${id}`, {
				onEvent: () => {
					if (first) first = false;
					else reload();
				},
			});
		});
		return () => {
			for (const off of offs) off();
		};
	}, [dimensionIds, reload]);
	return state;
}

/**
 * The map's side of a page: the linked features, the layer each one is in, and the map's picture
 * of them (only asked for when `picture` is set, as the full page shows it).
 */
export function useOnMap(
	slug: string,
	enabled: boolean,
	picture: boolean,
): OnMap {
	const loader = useDirectiveLoader();
	const linked = useLinked(slug, enabled);
	const features = linked.data?.features ?? [];
	const filter = pageFilter(slug);
	const withFeatures = filter !== null && features.length > 0;
	const dimensions = new Set(features.map((f) => f.dimension));
	const sameDimension = dimensions.size === 1 ? [...dimensions][0] : undefined;
	const named = useDirectiveData<FeaturesDirectiveData>(
		"features",
		{ filter: filter ?? "", columns: "layer" },
		loader,
		withFeatures,
	);
	const map = useDirectiveData<MapDirectiveData>(
		"map",
		{
			filter: filter ?? "",
			...(sameDimension ? { dimension: sameDimension } : {}),
		},
		loader,
		withFeatures && picture,
	);
	const layerOf = new Map<number, Layer>(
		(named.data?.rows ?? []).map((row) => [row.id, row.layer]),
	);
	return {
		linked,
		layerOf,
		view: map.data,
		mapHref: mapViewHref(slug, map.data),
	};
}

/**
 * The map at the view of the linked features (`view.mapUrl`) with the page open beside it. The
 * filter is left out: the page's features are shown with everything else, as the map shows them.
 */
export function mapViewHref(
	slug: string,
	view: MapDirectiveData | null,
): string {
	const url = new URL(view?.mapUrl ?? VIEWER_PATH, location.origin);
	url.searchParams.delete("filter");
	url.searchParams.set("page", slug);
	return `${url.pathname}${url.search}`;
}
