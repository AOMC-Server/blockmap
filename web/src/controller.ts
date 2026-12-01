import { upgradeLegacyQuery } from "@blockmap/shared/legacyLink";
import { convertView, type View } from "@blockmap/shared/view";
import { batch, effect, signal } from "@preact/signals";
import type { InferResponseType } from "hono/client";
import { api, showNotice } from "./api";
import { subscribe } from "./events";
import { pointsOf } from "./featureInfo";
import { drawFilter, exemptFromFilter, setSharedFilter } from "./filter";
import { loadLayers } from "./layers";
import { boundsOf, type Pt } from "./map/geometry";
import { MapView } from "./map/MapView";
import type { TileLookup } from "./map/tileLayer";
import { keepPanelsApart, openWikiPage, pageOpen } from "./pageOpen";
import { buildRenderLayers } from "./renderLayers";
import { rememberMapUrl } from "./router";
import {
	loadPosition,
	mapOutlineScales,
	savePosition,
	settings,
	shapeCacheEnabled,
	transitionFactor,
} from "./settings";
import {
	activeTool,
	contextMenu,
	currentMap,
	dimSlug,
	editor,
	effectiveRev,
	embed,
	type FeatureData,
	interfaceHidden,
	isLayerHidden,
	isolatedUpload,
	layersData,
	loadError,
	mapAway,
	mapEpoch,
	noHover,
	popup,
	preloadProgress,
	type RevisionInfo,
	rev,
	setLayersHidden,
	sharedLayers,
	tilesPaused,
	user,
	view,
	visibleDimensions,
} from "./state";
import { initTools } from "./tools";
import { stopDraw } from "./tools/draw";
import { openFeaturePopup } from "./tools/features";
import { formatUrl, parseUrl } from "./url";

/** The response of the tile hash lookup, typed from the server's route (the query is not typed there). */
type TileHashes = InferResponseType<
	(typeof api.api.dimensions)[":dim"]["tiles"][":zoom"]["hashes"]["$get"],
	200
>;

/** The live map instance, for UI that needs to talk to it. */
export const mapView = signal<MapView | null>(null);

/** Loads who is logged in. False if the server could not be asked. */
export async function loadUser(): Promise<boolean> {
	try {
		const res = await api.api.me.$get();
		if (res.ok) setIfChanged(user, (await res.json()).user);
		return res.ok;
	} catch {
		return false;
	}
}

/** Sets a signal to a value read from the server, unless it is the same: a map that is already there is not disturbed. */
function setIfChanged<T>(target: { peek(): T; value: T }, value: T) {
	if (JSON.stringify(target.peek()) !== JSON.stringify(value))
		target.value = value;
}

async function fetchMap() {
	try {
		const res = await api.api.map.$get();
		return res.ok ? await res.json() : null;
	} catch {
		return null;
	}
}

/** For pages without the map: loads the map details (name, dimensions, your role). */
export async function loadMapDetail(): Promise<boolean> {
	const detail = await fetchMap();
	if (detail) setIfChanged(currentMap, detail);
	return detail !== null;
}

/** What the standalone pages need: the map details and the user. False if either failed. */
export async function loadPageData(): Promise<boolean> {
	const [mapLoaded, userLoaded] = await Promise.all([
		loadMapDetail(),
		loadUser(),
	]);
	return mapLoaded && userLoaded;
}

function closeFeatureUi() {
	contextMenu.value = null;
	stopDraw();
	editor.value = null;
	popup.value = null;
}

/** Where you last were in each dimension, for ones whose coordinates can't be converted. */
const lastViews = new Map<string, View>();

/**
 * Switches dimension and moves the camera to match. Related dimensions keep showing the same
 * place (overworld to nether divides coordinates by 8); for an unrelated one (the End) there is
 * no such place, so you land where you last were there, or at its origin the first time.
 */
export function selectDimension(slug: string) {
	if (!visibleDimensions.value.some((d) => d.slug === slug)) return;
	const detail = currentMap.value;
	const mv = mapView.value;
	const from = dimSlug.value;
	if (detail && mv && from && from !== slug) {
		const scaleOf = (s: string) =>
			detail.dimensions.find((d) => d.slug === s)?.scale ?? null;
		const here = mv.getView();
		lastViews.set(from, here);
		const converted = convertView(
			here,
			scaleOf(from),
			scaleOf(slug),
			detail.maxZoom,
		);
		mv.setView(
			converted ??
				lastViews.get(slug) ?? { centerX: 0, centerZ: 0, zoom: here.zoom },
		);
	}
	closeFeatureUi();
	// An upload is only shown alone in its own dimension.
	isolatedUpload.value = null;
	// The layers of a shared link belong to its dimension.
	if (slug !== from) sharedLayers.value = null;
	dimSlug.value = slug;
}

/** Shows one upload's tiles on their own, zoomed to where it reached unless `fit` is false. */
export function isolateUpload(r: RevisionInfo, fit = true) {
	const slug = currentMap.value?.dimensions.find(
		(d) => d.id === r.dimensionId,
	)?.slug;
	if (!slug || !visibleDimensions.value.some((d) => d.slug === slug)) {
		showNotice("This upload belongs to an archived dimension.", "error");
		return;
	}
	selectDimension(slug);
	setRev(null);
	isolatedUpload.value = r;
	if (fit && r.bbox)
		mapView.value?.fitBounds(r.bbox, { padding: 120, closestZoom: 0 });
}

/** Views a revision; the head (or anything newer) means "latest". */
export function setRev(value: number | null) {
	// Looking at a point in time means looking at the whole map again.
	if (value !== null) isolatedUpload.value = null;
	const head = currentMap.value?.map.headRev ?? 0;
	rev.value = value === null || value >= head ? null : Math.max(value, 0);
}

/** An upload shown on its own is erased when it is deleted; stop showing it then. */
async function dropIsolatedIfGone() {
	const shown = isolatedUpload.value;
	if (!shown) return;
	try {
		const res = await api.api.revisions[":id"].$get({
			param: { id: String(shown.id) },
		});
		if (res.status === 404 && isolatedUpload.value?.id === shown.id)
			isolatedUpload.value = null;
	} catch {}
}

/**
 * Re-reads the map so a new head revision, renamed or archived dimensions and the like show up
 * without a reload. The signal is only assigned when something changed, since that restarts
 * the tile and layer loads.
 */
export async function refreshMap(): Promise<void> {
	const current = currentMap.value;
	const detail = await fetchMap();
	if (!current || !detail || currentMap.value !== current) return;
	if (JSON.stringify(detail) === JSON.stringify(current)) return;
	currentMap.value = detail;
	if (detail.map.epoch !== current.map.epoch) void dropIsolatedIfGone();
	// The dimension being viewed may have been archived.
	const visible = visibleDimensions.value;
	if (!visible.some((d) => d.slug === dimSlug.value)) {
		sharedLayers.value = null;
		dimSlug.value = visible[0]?.slug ?? null;
	}
}

/** How close to the middle of the map (css pixels) a tap hides the crosshair. */
const CROSSHAIR_TAP_RADIUS = 24;

/** A layer that is hidden would show nothing at the place we are taking the user to. */
export function revealLayer(layerId: number) {
	const layer = layersData.value.find((l) => l.id === layerId);
	if (layer && isLayerHidden(layer)) setLayersHidden([layer], false);
}

/** Shows a feature: its layer switched on, the map fitted to it and its popup open. */
export function goToFeature(f: FeatureData) {
	const mv = mapView.value;
	if (!mv) return;
	const layers = layersData.value;
	const listing = layers.filter((l) => l.features.some((x) => x.id === f.id));
	if (!listing.some((l) => !isLayerHidden(l)))
		revealLayer(
			listing.find((l) => l.id === f.layerId)?.id ??
				listing[0]?.id ??
				f.layerId,
		);
	mv.fitBounds(boundsOf(pointsOf(f)), { padding: 140 });
	// A feature the filter hides is drawn anyway while its popup is open.
	batch(() => {
		exemptFromFilter(f);
		openFeaturePopup(f);
	});
}

/** Moves the map to show these features, in the dimension being viewed. Their layers are switched on if none of them is shown. */
export function fitFeatures(features: readonly FeatureData[]) {
	const first = features[0];
	if (!first || !mapView.value) return;
	const shown = features.some((f) =>
		layersData.value.some(
			(l) => !isLayerHidden(l) && l.features.some((x) => x.id === f.id),
		),
	);
	if (!shown) revealLayer(first.layerId);
	fitPoints(features.flatMap((f) => pointsOf(f)));
}

/** Moves the map to show these points, in the dimension being viewed. */
export function fitPoints(points: readonly Pt[]) {
	if (points.length === 0) return;
	mapView.value?.fitBounds(boundsOf(points), { padding: 140 });
}

/** Goes to a feature once the layers it may be in have loaded (see `goToFeature`). */
function goToFeatureWhenLoaded(target: number) {
	const stop = effect(() => {
		const layers = layersData.value;
		if (layers.length === 0) return;
		const f = layers.flatMap((l) => l.features).find((f) => f.id === target);
		queueMicrotask(() => {
			stop();
			if (f) goToFeature(f);
		});
	});
}

/**
 * Moves the map to an address of the map (a link in a wiki page or a popup) without a page load:
 * the dimension, view, moment, layers, filter and feature it names, as opening it would. What it
 * does not name stays as it is, and so does the wiki page beside the map, unless it names one.
 */
export function moveToMapUrl(href: string) {
	const target = new URL(href, location.origin);
	// Old links to `/` carry a Leaflet zoom level; the server converts it on a full load, and so here.
	const search =
		target.pathname === "/" ? upgradeLegacyQuery(target.search) : target.search;
	const s = parseUrl(search);
	const dim =
		visibleDimensions.value.find((d) => d.slug === s.dim)?.slug ?? null;
	if (dim !== null && dim !== dimSlug.value) selectDimension(dim);
	const { centerX, centerZ, zoom } = s.view;
	if (
		dim !== null ||
		centerX !== undefined ||
		centerZ !== undefined ||
		zoom !== undefined
	) {
		mapView.value?.setView(s.view);
		setRev(s.rev);
	}
	if (dim !== null && s.layers !== null) sharedLayers.value = new Set(s.layers);
	if (s.filter !== null) setSharedFilter(s.filter);
	if (s.feature !== null) goToFeatureWhenLoaded(s.feature);
	if (s.page) openWikiPage(s.page.slug, s.page.section);
}

/** Starts the app: loads the map, builds the canvas, and wires URL sync and head polling. */
export async function boot(container: HTMLElement) {
	const initial = parseUrl(location.search);
	embed.value = initial.embed;
	const [detail] = await Promise.all([fetchMap(), loadUser()]);
	if (!detail) {
		loadError.value =
			"Failed to load the map. Check your connection and try again.";
		return;
	}
	currentMap.value = detail;
	const dims = visibleDimensions.value;

	// The URL wins; without a place in it, fall back to where you were, then to your default.
	const urlNamesPlace =
		initial.dim !== null ||
		initial.view.centerX !== undefined ||
		initial.view.centerZ !== undefined;
	const saved =
		settings.value.rememberPosition && !initial.embed && !urlNamesPlace
			? loadPosition()
			: null;
	const startDim =
		[initial.dim, saved?.dim, settings.value.defaultDimension]
			.map((slug) => dims.find((d) => d.slug === slug)?.slug)
			.find((slug) => slug !== undefined) ??
		dims[0]?.slug ??
		null;
	dimSlug.value = startDim;
	if (initial.layers && startDim === initial.dim)
		sharedLayers.value = new Set(initial.layers);
	// The filter is not tied to a dimension, so a link's filter stays when you switch.
	if (initial.filter !== null) setSharedFilter(initial.filter);
	const startView = saved && saved.dim === startDim ? saved.view : initial.view;
	setRev(initial.rev);

	const mv = new MapView(container, {
		tileSize: detail.map.tileSize,
		maxZoom: detail.maxZoom,
		view: startView,
	});
	view.value = mv.getView();
	let shownView = mv.getView();
	mv.on("viewchange", (v) => {
		view.value = v;
		// Moving the map brings back the interface.
		if (
			v.centerX !== shownView.centerX ||
			v.centerZ !== shownView.centerZ ||
			v.zoom !== shownView.zoom
		)
			interfaceHidden.value = false;
		shownView = v;
	});
	mv.on("click", (e) => {
		// Only while the crosshair is shown and nothing else is aiming with it.
		if (
			!noHover.value ||
			!settings.value.showCoordinates ||
			activeTool.value !== "none" ||
			editor.value
		)
			return;
		const { width, height } = mv.getSize();
		if (Math.hypot(e.sx - width / 2, e.sy - height / 2) <= CROSSHAIR_TAP_RADIUS)
			interfaceHidden.value = true;
	});
	mv.on("preloadprogress", (p) => {
		preloadProgress.value = p;
	});
	initTools(mv);
	mapView.value = mv;
	effect(() => {
		mv.away = mapAway.value;
	});
	if (initial.page) openWikiPage(initial.page.slug, initial.page.section);
	effect(() =>
		mv.setMotionScale(transitionFactor(settings.value.transitionSpeed)),
	);
	effect(() => mv.setPinClusterDistance(settings.value.pinClusterDistance));
	effect(() => mv.setBlockHighlight(settings.value.highlightBlock));
	effect(() => mv.setHoverLook(settings.value.hoverLook));
	effect(() =>
		mv.setShapeCache(
			shapeCacheEnabled(settings.value.shapeCache, navigator.userAgent),
		),
	);
	effect(() => {
		const {
			debugRender,
			tileOutlines,
			chunkOutlines,
			regionOutlines,
			mapOutlines,
		} = settings.value;
		mv.setDebug({
			debug: debugRender,
			tileOutlines,
			chunkOutlines,
			regionOutlines,
			mapScales: mapOutlineScales(mapOutlines),
		});
		mv.setTilesPaused(debugRender && tilesPaused.value);
	});

	let lastDim: string | null = null;
	let lastOnly: number | null = null;
	effect(() => {
		const dim = dimSlug.value;
		const r = effectiveRev.value;
		const only = isolatedUpload.value?.id ?? null;
		const epoch = mapEpoch.value;
		if (!dim) return;
		const query =
			only === null ? `rev=${r}&v=${epoch}` : `only=${only}&v=${epoch}`;
		// Isolated uploads are drawn on the fly and have no hashes to look up.
		const lookup: TileLookup | undefined =
			only === null
				? async (z, rect, signal) => {
						const area = `minX=${rect.minX}&minY=${rect.minY}&maxX=${rect.maxX}&maxY=${rect.maxY}`;
						const res = await fetch(
							`/api/dimensions/${dim}/tiles/${z}/hashes?${area}&${query}`,
							{ signal },
						);
						if (!res.ok) throw new Error(`tile lookup ${res.status}`);
						const body = (await res.json()) as TileHashes;
						return new Map(
							body.tiles.map((t) => [`${t.x}/${t.y}`, `/blobs/${t.hash}.webp`]),
						);
					}
				: undefined;
		// Keep the old tiles up while new ones load, except when switching what is shown.
		mv.setTileSource(
			(z, x, y) => `/api/dimensions/${dim}/tiles/${z}/${x}/${y}?${query}`,
			dim === lastDim && only === lastOnly,
			lookup,
		);
		lastDim = dim;
		lastOnly = only;
	});
	effect(() => {
		const dim = currentMap.value?.dimensions.find(
			(d) => d.slug === dimSlug.value,
		);
		mv.setPreload(settings.value.preloadSpawn ? (dim?.preload ?? []) : []);
	});

	// Reload layers whenever what we are looking at (head, dimension, time) changes.
	// Debounced so dragging the time slider does not fire a request per step.
	let layersTimer: ReturnType<typeof setTimeout> | undefined;
	let layersDim: string | null = null;
	effect(() => {
		currentMap.value?.map.headRev;
		// What you may edit changes with maintenance.
		currentMap.value?.map.maintenance;
		const dim = dimSlug.value;
		rev.value;
		clearTimeout(layersTimer);
		// Another dimension's overlays do not belong on this map: drop them and load at once.
		// Within a dimension the old ones stay up until the new ones arrive.
		if (dim !== layersDim) {
			layersDim = dim;
			layersData.value = [];
			void loadLayers();
			return;
		}
		layersTimer = setTimeout(() => void loadLayers(), 120);
	});

	// A link to a feature goes to it once the layers it may be in have loaded.
	if (initial.feature !== null && startDim === initial.dim)
		goToFeatureWhenLoaded(initial.feature);

	// Draw the layers the user has switched on.
	effect(() => {
		mv.setFeatures(
			buildRenderLayers(
				layersData.value,
				isLayerHidden,
				drawFilter.value ?? undefined,
			),
		);
	});

	let urlTimer: ReturnType<typeof setTimeout> | undefined;
	effect(() => {
		const state = {
			dim: dimSlug.value ?? "",
			view: view.value,
			rev: rev.value,
			embed: embed.value,
			page: pageOpen.value,
		};
		clearTimeout(urlTimer);
		urlTimer = setTimeout(() => {
			// Another screen is showing: its address is not the map's to write.
			if (!state.dim || mapAway.peek()) return;
			const url = formatUrl(state);
			history.replaceState(null, "", url);
			rememberMapUrl(url);
			if (settings.value.rememberPosition && !state.embed) {
				savePosition({ dim: state.dim, view: state.view });
			}
		}, 200);
	});

	// The server announces map changes; polling is only the fallback while the stream is down.
	subscribe("map", {
		onEvent: (m, { snapshot }) => {
			const current = currentMap.value?.map;
			const same =
				current?.headRev === m.headRev &&
				current.epoch === m.epoch &&
				current.maintenance === m.maintenance;
			if (snapshot && same) return;
			void refreshMap();
		},
		poll: () => void refreshMap(),
		pollMs: 30_000,
	});

	followLayers();
	keepPanelsApart();
}

/**
 * Reloads the layers when someone else changes those of the dimension being viewed. A feature
 * being edited keeps its draft in the editor itself, so a reload would not lose it, but the
 * feature or layer under it could vanish or move; so while the editor is open the reload waits
 * until it closes.
 */
function followLayers() {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stale = false;
	const reload = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (editor.peek() !== null) stale = true;
			else void loadLayers();
		}, 300);
	};
	effect(() => {
		if (editor.value === null && stale) {
			stale = false;
			reload();
		}
	});

	// Popups of features in private layers show page changes too, but the layers topic leaves those
	// out (see `announcePage`), so every page change reloads the layers as well.
	let pagesFirst = true;
	subscribe("wiki", {
		onEvent: () => {
			if (pagesFirst) pagesFirst = false;
			else reload();
		},
	});

	let followed: number | null = null;
	let unsubscribe: (() => void) | undefined;
	effect(() => {
		const id =
			currentMap.value?.dimensions.find((d) => d.slug === dimSlug.value)?.id ??
			null;
		if (id === followed) return;
		followed = id;
		unsubscribe?.();
		unsubscribe = undefined;
		stale = false;
		clearTimeout(timer);
		if (id === null) return;
		// Layers are loaded when the dimension changes; the first delivery is only their state.
		let first = true;
		unsubscribe = subscribe(`layers:${id}`, {
			onEvent: () => {
				if (first) first = false;
				else reload();
			},
		});
	});
}
