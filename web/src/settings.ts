import type { PanelResize } from "@aomc-server/block-ui";
import {
	isModeChoice,
	isStyle,
	type ModeChoice,
	type StyleId,
} from "@aomc-server/block-ui/theme";
import { createWidthStore } from "@aomc-server/block-ui/width";
import { MAX_FILTER_LENGTH } from "@blockmap/shared/featureFilter";
import type { Player } from "@blockmap/shared/players";
import type { View } from "@blockmap/shared/view";
import { signal } from "@preact/signals";
import { parseRecentPlayers, withRecentPlayer } from "./players";

/** How quickly the camera moves between views; the factor scales how long a transition takes. */
export const TRANSITION_SPEEDS = [
	{ id: "slow", name: "Slow", factor: 2 },
	{ id: "normal", name: "Normal", factor: 1 },
	{ id: "fast", name: "Fast", factor: 0.5 },
	{ id: "instant", name: "Instant", factor: 0 },
] as const;
export type TransitionSpeed = (typeof TRANSITION_SPEEDS)[number]["id"];

export const isTransitionSpeed = (value: unknown): value is TransitionSpeed =>
	TRANSITION_SPEEDS.some((t) => t.id === value);

/** The duration factor for a speed: 1 is normal, 0 skips the animation. */
export const transitionFactor = (speed: TransitionSpeed): number =>
	TRANSITION_SPEEDS.find((t) => t.id === speed)?.factor ?? 1;

/** Which in-game map outlines the debug view draws: one map scale (0–4), all of them, or none. */
export const MAP_OUTLINE_CHOICES = [
	{ id: "off", name: "Off", scales: [] },
	{ id: "0", name: "1:1 (128 blocks)", scales: [0] },
	{ id: "1", name: "1:2 (256 blocks)", scales: [1] },
	{ id: "2", name: "1:4 (512 blocks)", scales: [2] },
	{ id: "3", name: "1:8 (1024 blocks)", scales: [3] },
	{ id: "4", name: "1:16 (2048 blocks)", scales: [4] },
	{ id: "all", name: "All scales", scales: [0, 1, 2, 3, 4] },
] as const;
export type MapOutlines = (typeof MAP_OUTLINE_CHOICES)[number]["id"];

export const isMapOutlines = (value: unknown): value is MapOutlines =>
	MAP_OUTLINE_CHOICES.some((c) => c.id === value);

/** The map scales to outline for a choice. */
export const mapOutlineScales = (choice: MapOutlines): readonly number[] =>
	MAP_OUTLINE_CHOICES.find((c) => c.id === choice)?.scales ?? [];

/**
 * Whether lines and areas are drawn once into an image that is moved and scaled while the map
 * pans and zooms, instead of being drawn again every frame. Firefox draws them slowly enough for
 * that to help a lot; elsewhere it is not needed. "auto" turns it on in Firefox only.
 */
export const SHAPE_CACHE_CHOICES = [
	{ id: "auto", name: "Automatic" },
	{ id: "on", name: "On" },
	{ id: "off", name: "Off" },
] as const;
export type ShapeCache = (typeof SHAPE_CACHE_CHOICES)[number]["id"];

export const isShapeCache = (value: unknown): value is ShapeCache =>
	SHAPE_CACHE_CHOICES.some((c) => c.id === value);

/** Whether the shape cache is used for a choice, given the browser's user agent. */
export function shapeCacheEnabled(
	choice: ShapeCache,
	userAgent: string,
): boolean {
	if (choice === "auto") return /\bFirefox\//.test(userAgent);
	return choice === "on";
}

export const PIN_CLUSTER_MIN = 8;
export const PIN_CLUSTER_MAX = 120;
export const PIN_CLUSTER_DEFAULT = 56;

/** Hovered or selected lines and areas: their look relative to the normal one, in percent. */
export const HOVER_PERCENT_MAX = 300;
export type HoverLook = {
	/** Width of the line, or an area's outline. */
	width: number;
	/** Opacity of the line, or an area's outline. */
	opacity: number;
	/** Opacity of an area's fill. */
	fill: number;
};
/** About how hovering looked before it could be set: lines 3 px to 5, fills 20% to 33%. */
export const DEFAULT_HOVER_LOOK: HoverLook = {
	width: 170,
	opacity: 100,
	fill: 165,
};

/** Per-browser preferences, kept in localStorage. */
export type Settings = {
	showCoordinates: boolean;
	showOverworldEquivalent: boolean;
	showScale: boolean;
	/** Outline the block under the mouse when zoomed in far enough to see it. */
	highlightBlock: boolean;
	rememberPosition: boolean;
	/** Dimension slug to open when the URL names none; null = the first one. */
	defaultDimension: string | null;
	mode: ModeChoice;
	style: StyleId;
	/** Colour the interface after the dimension being viewed, rather than always the overworld. */
	dimensionColours: boolean;
	/** Camera animations (moving to an upload, zooming): how long they take. */
	transitionSpeed: TransitionSpeed;
	/** History panel: only uploads whose area is in view, rather than all of the dimension's. */
	historyInView: boolean;
	/** History panel: only your own uploads. */
	historyMineOnly: boolean;
	/** How close map pins must be to merge into one numbered marker (px, at the moment a level switches in). */
	pinClusterDistance: number;
	/** Mark the features that link to a wiki page on the map. */
	showPageMarkers: boolean;
	/** How a hovered or selected line or area is drawn, relative to how it normally is. */
	hoverLook: HoverLook;
	/** Load the dimension's low resolution tiles around spawn in the background. */
	preloadSpawn: boolean;
	/** Draw lines and areas from a cached image while moving the map; see SHAPE_CACHE_CHOICES. */
	shapeCache: ShapeCache;
	/** Map debugging: colour tiles by load state, label them and show renderer statistics. */
	debugRender: boolean;
	/** Draw the edges of the map tiles being shown. */
	tileOutlines: boolean;
	/** Draw the edges of Minecraft chunks (16×16 blocks). */
	chunkOutlines: boolean;
	/** Draw the edges of region files (512×512 blocks). */
	regionOutlines: boolean;
	/** Draw the areas in-game maps show, at one map scale or all of them. */
	mapOutlines: MapOutlines;
};

export const DEFAULT_SETTINGS: Settings = {
	showCoordinates: true,
	showOverworldEquivalent: true,
	showScale: true,
	highlightBlock: true,
	rememberPosition: false,
	defaultDimension: null,
	mode: "dark",
	style: "bedrock",
	dimensionColours: true,
	transitionSpeed: "normal",
	historyInView: false,
	historyMineOnly: false,
	pinClusterDistance: PIN_CLUSTER_DEFAULT,
	showPageMarkers: true,
	hoverLook: DEFAULT_HOVER_LOOK,
	preloadSpawn: true,
	shapeCache: "auto",
	debugRender: false,
	tileOutlines: false,
	chunkOutlines: false,
	regionOutlines: false,
	mapOutlines: "off",
};

/** Also read by the inline script in index.html, which sets the theme before first paint. */
const SETTINGS_KEY = "blockmap.settings";
const POSITION_KEY = "blockmap.position";

/** Reads settings from stored JSON, falling back to the default for anything missing or invalid. */
export function parseSettings(raw: string | null): Settings {
	const result: Settings = { ...DEFAULT_SETTINGS };
	if (!raw) return result;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return result;
	}
	if (typeof data !== "object" || data === null) return result;
	const stored = data as Record<string, unknown>;
	for (const key of [
		"showCoordinates",
		"showOverworldEquivalent",
		"showScale",
		"highlightBlock",
		"rememberPosition",
		"dimensionColours",
		"historyInView",
		"historyMineOnly",
		"preloadSpawn",
		"showPageMarkers",
		"debugRender",
		"tileOutlines",
		"chunkOutlines",
		"regionOutlines",
	] as const) {
		if (typeof stored[key] === "boolean") result[key] = stored[key];
	}
	if (
		typeof stored.defaultDimension === "string" &&
		stored.defaultDimension !== ""
	) {
		result.defaultDimension = stored.defaultDimension;
	}
	if (
		typeof stored.pinClusterDistance === "number" &&
		Number.isFinite(stored.pinClusterDistance)
	) {
		result.pinClusterDistance = Math.round(
			Math.min(
				Math.max(stored.pinClusterDistance, PIN_CLUSTER_MIN),
				PIN_CLUSTER_MAX,
			),
		);
	}
	if (typeof stored.hoverLook === "object" && stored.hoverLook !== null) {
		const look = stored.hoverLook as Record<string, unknown>;
		const percent = (v: unknown, fallback: number) =>
			typeof v === "number" && Number.isFinite(v)
				? Math.round(Math.min(Math.max(v, 0), HOVER_PERCENT_MAX))
				: fallback;
		result.hoverLook = {
			width: percent(look.width, DEFAULT_HOVER_LOOK.width),
			opacity: percent(look.opacity, DEFAULT_HOVER_LOOK.opacity),
			fill: percent(look.fill, DEFAULT_HOVER_LOOK.fill),
		};
	}
	if (isModeChoice(stored.mode)) result.mode = stored.mode;
	if (isStyle(stored.style)) result.style = stored.style;
	if (isTransitionSpeed(stored.transitionSpeed))
		result.transitionSpeed = stored.transitionSpeed;
	if (isShapeCache(stored.shapeCache)) result.shapeCache = stored.shapeCache;
	if (isMapOutlines(stored.mapOutlines))
		result.mapOutlines = stored.mapOutlines;
	return result;
}

export type SavedPosition = { dim: string; view: View };

export function parsePosition(raw: string | null): SavedPosition | null {
	if (!raw) return null;
	try {
		const p = JSON.parse(raw) as Partial<SavedPosition> | null;
		const v = p?.view;
		if (
			typeof p?.dim === "string" &&
			p.dim !== "" &&
			v &&
			Number.isFinite(v.centerX) &&
			Number.isFinite(v.centerZ) &&
			Number.isFinite(v.zoom)
		) {
			return {
				dim: p.dim,
				view: { centerX: v.centerX, centerZ: v.centerZ, zoom: v.zoom },
			};
		}
	} catch {}
	return null;
}

function read(key: string): string | null {
	try {
		return globalThis.localStorage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

function write(key: string, value: string | null) {
	try {
		if (value === null) globalThis.localStorage?.removeItem(key);
		else globalThis.localStorage?.setItem(key, value);
	} catch {
		// Storage can be unavailable (private mode, full); settings then last for this visit only.
	}
}

export const settings = signal<Settings>(parseSettings(read(SETTINGS_KEY)));

/** `persist: false` applies a change without saving it yet, for values that change continuously. */
export function updateSettings(patch: Partial<Settings>, persist = true) {
	settings.value = { ...settings.value, ...patch };
	if (persist) write(SETTINGS_KEY, JSON.stringify(settings.value));
	if (patch.rememberPosition === false) write(POSITION_KEY, null);
}

export const loadPosition = () => parsePosition(read(POSITION_KEY));

export function savePosition(position: SavedPosition) {
	write(POSITION_KEY, JSON.stringify(position));
}

const RECENT_PLAYERS_KEY = "blockmap.recentPlayers";

export const loadRecentPlayers = () =>
	parseRecentPlayers(read(RECENT_PLAYERS_KEY));

/** Remembers a player that was picked for a feature, to offer first next time. */
export function rememberPlayer(player: Player) {
	write(
		RECENT_PLAYERS_KEY,
		JSON.stringify(withRecentPlayer(loadRecentPlayers(), player)),
	);
}

const LAYERS_KEY = "blockmap.layers";
/** Most layer choices that are kept; the oldest are dropped, so deleted layers don't pile up. */
const MAX_LAYER_CHOICES = 500;

/** Which layers were shown or hidden on purpose (layerId -> hidden), from stored JSON. */
export function parseLayerChoices(raw: string | null): Map<number, boolean> {
	const choices = new Map<number, boolean>();
	if (!raw) return choices;
	try {
		const data = JSON.parse(raw) as unknown;
		if (data && typeof data === "object" && !Array.isArray(data)) {
			for (const [key, hidden] of Object.entries(data)) {
				const id = Number(key);
				if (Number.isInteger(id) && id > 0 && typeof hidden === "boolean")
					choices.set(id, hidden);
			}
		}
	} catch {}
	return choices;
}

export const loadLayerChoices = () => parseLayerChoices(read(LAYERS_KEY));

/** Remembers the layer choices for the next visit. */
export function saveLayerChoices(choices: ReadonlyMap<number, boolean>) {
	const kept = [...choices].slice(-MAX_LAYER_CHOICES);
	write(LAYERS_KEY, JSON.stringify(Object.fromEntries(kept)));
}

const FILTER_KEY = "blockmap.filter";

/** The feature filter text of an earlier visit, from storage; "" when there is none or it is not usable. */
export function parseStoredFilter(raw: string | null): string {
	return raw !== null && raw.length <= MAX_FILTER_LENGTH ? raw : "";
}

export const loadFilterText = () => parseStoredFilter(read(FILTER_KEY));

/** Remembers your own feature filter for the next visit; an empty one is forgotten. */
export function saveFilterText(text: string) {
	write(FILTER_KEY, text.trim() === "" ? null : text);
}

/** Width in pixels of the right-hand side panel, which can be dragged wider or narrower. */
export const panelWidth = createWidthStore({
	key: "blockmap.panelWidth",
	min: 320,
	// The widest it may be: most of the window, but always leaving some map.
	max: (w) => Math.max(320, Math.min(w - 16, w * 0.7, 900)),
	default: 400,
	// Everything that sits beside the panel (the boss bar, the panel itself) follows this variable.
	cssVar: "--panel-w",
	cssValue: (w) => `min(${w}px, calc(100vw - 16px))`,
});

/** For the library's Panel (`resize={panelResize}`): the width above, dragged at the panel's left edge. */
export const panelResize: PanelResize = {
	get width() {
		return panelWidth.width.value;
	},
	min: panelWidth.min,
	get max() {
		return panelWidth.max();
	},
	onChange: panelWidth.set,
	onReset: panelWidth.reset,
};
