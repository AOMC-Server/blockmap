/**
 * The data behind the wiki's directives (`::features`, `::pages`, `::map`): what matches a filter,
 * as the viewer may see it. Each builder answers either its data or the 400 or 404 to send back.
 */
import type { Dye, Point } from "@blockmap/shared";
import {
	type FeatureFilter,
	type FilterContext,
	type FilterFeature,
	parseFeatureFilter,
} from "@blockmap/shared/featureFilter";
import { type LineGeometry, linePaths } from "@blockmap/shared/features";
import { VIEWER_PATH } from "@blockmap/shared/legacyLink";
import { MIN_ZOOM } from "@blockmap/shared/view";
import { MAX_DIRECTIVE_ROWS, parseBody } from "@blockmap/shared/wiki";
import {
	type CountDirectiveData,
	DEFAULT_DIRECTIVE_COLUMNS,
	DIRECTIVE_COLUMNS,
	type DirectiveColumn,
	type DirectiveFeature,
	type FeaturesDirectiveData,
	type MapDirectiveData,
	type PagesDirectiveData,
} from "@blockmap/shared/wikiApi";
import { parsePageFilter } from "@blockmap/shared/wikiFilter";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "./db/client";
import { dimensions, layers } from "./db/schema";
import { defaultDimension, dimensionBySlug } from "./dimensionLookup";
import { type FeatureView, featuresOfLayers } from "./features";
import type { Viewer } from "./pageLinks";
import { countPages, searchPages } from "./pages";
import { canViewLayer, layerRolesOf } from "./permissions";
import { PREVIEW_H, PREVIEW_W } from "./preview";
import { dyeOf } from "./previewFeatures";

export type DirectiveAttributes = Record<string, string>;

export type DirectiveIssue = { path: string[]; message: string; at?: number };

export type DirectiveFailure = {
	status: 400 | 404;
	body: { error: string; issues?: DirectiveIssue[] };
};

export type DirectiveResult<T> =
	| { ok: true; data: T }
	| ({ ok: false } & DirectiveFailure);

/** How many directive results the server keeps for reuse (the least recently used go first). */
export const DIRECTIVE_CACHE_MAX = 200;

/** Padding around the features of a map, in blocks, at least this much and a tenth of the larger side. */
const MIN_PADDING = 16;
const PADDING_SHARE = 0.1;

const fail = (
	status: 400 | 404,
	error: string,
	issues?: DirectiveIssue[],
): DirectiveResult<never> => ({
	ok: false,
	status,
	body: issues ? { error, issues } : { error },
});

const invalidFilter = (error: string, at: number) =>
	fail(400, "invalid filter", [
		{ path: ["attributes", "filter"], message: error, at },
	]);

const invalidAttribute = (name: string, message: string) =>
	fail(400, "invalid request", [{ path: ["attributes", name], message }]);

/** The trimmed value of an attribute, or undefined when it is missing or blank. */
function given(attrs: DirectiveAttributes, name: string): string | undefined {
	const value = attrs[name]?.trim();
	return value ? value : undefined;
}

/** The dimension an attribute names (undefined when it names none); 400 when there is no such one. */
function namedDimension(db: Db, attrs: DirectiveAttributes) {
	const slug = given(attrs, "dimension");
	if (slug === undefined) return { ok: true as const, dimension: undefined };
	const dimension = dimensionBySlug(db, slug);
	if (!dimension)
		return {
			ok: false as const,
			result: invalidAttribute("dimension", `There is no dimension “${slug}”.`),
		};
	return { ok: true as const, dimension };
}

/** A comma-separated list of allowed words; the fallback when the attribute is missing. */
function wordsOf<T extends string>(
	attrs: DirectiveAttributes,
	name: string,
	allowed: readonly T[],
	fallback: readonly T[],
): { ok: true; words: T[] } | { ok: false; result: DirectiveResult<never> } {
	const text = given(attrs, name);
	if (text === undefined) return { ok: true, words: [...fallback] };
	const words = [
		...new Set(
			text
				.split(",")
				.map((w) => w.trim())
				.filter((w) => w !== ""),
		),
	];
	const bad = words.find((w) => !(allowed as readonly string[]).includes(w));
	if (bad !== undefined)
		return {
			ok: false,
			result: invalidAttribute(
				name,
				`Unknown ${name} “${bad}”. Use ${allowed.join(", ")}.`,
			),
		};
	return { ok: true, words: words as T[] };
}

/** A single word of an attribute, one of the allowed, or the fallback. */
function wordOf<T extends string>(
	attrs: DirectiveAttributes,
	name: string,
	allowed: readonly T[],
	fallback: T,
): { ok: true; word: T } | { ok: false; result: DirectiveResult<never> } {
	const found = wordsOf(attrs, name, allowed, [fallback]);
	if (!found.ok) return found;
	if (found.words.length !== 1)
		return {
			ok: false,
			result: invalidAttribute(
				name,
				`Give one ${name}: ${allowed.join(", ")}.`,
			),
		};
	return { ok: true, word: found.words[0] as T };
}

/** The feature filter of an attribute: null when there is none. */
function filterOf(attrs: DirectiveAttributes) {
	const parsed = parseFeatureFilter(attrs.filter ?? "");
	return parsed.ok
		? ({ ok: true, filter: parsed.filter } as const)
		: ({ ok: false, result: invalidFilter(parsed.error, parsed.at) } as const);
}

type VisibleLayer = {
	id: number;
	name: string;
	/** The layer's colour as stored: a dye's name. */
	color: string;
	dimensionId: number;
	dimension: string;
};

/** The live layers the viewer may see, of one dimension or of all. */
function visibleLayers(
	db: Db,
	viewer: Viewer,
	dimensionId: number | undefined,
): Map<number, VisibleLayer> {
	const rows = db
		.select({ layer: layers, dimension: dimensions.slug })
		.from(layers)
		.innerJoin(dimensions, eq(dimensions.id, layers.dimensionId))
		.where(
			and(
				isNull(layers.deletedAt),
				dimensionId === undefined
					? undefined
					: eq(layers.dimensionId, dimensionId),
			),
		)
		.orderBy(layers.sortOrder, layers.id)
		.all();
	const roleOn = layerRolesOf(db, viewer.user);
	const out = new Map<number, VisibleLayer>();
	for (const { layer, dimension } of rows)
		if (canViewLayer(viewer.role, layer, roleOn(layer)))
			out.set(layer.id, {
				id: layer.id,
				name: layer.name,
				color: layer.color,
				dimensionId: layer.dimensionId,
				dimension,
			});
	return out;
}

/** The ids of the live layers the viewer may see, of every dimension. */
export function visibleLayerIdsOf(db: Db, viewer: Viewer): number[] {
	return [...visibleLayers(db, viewer, undefined).keys()];
}

/** A feature that matches, with the layer it is listed under (the viewer may see that layer). */
type Match = { view: FeatureView; layer: VisibleLayer };

/**
 * The features the viewer may see that the filter matches, in the given dimension (or all). A
 * feature in several visible layers is listed once, under its home layer when that is visible.
 * The filter sees the layers the viewer may see, and the areas among the features they see.
 */
function matchingFeatures(
	db: Db,
	viewer: Viewer,
	dimensionId: number | undefined,
	filter: FeatureFilter | null,
): Match[] {
	const visible = visibleLayers(db, viewer, dimensionId);
	const listed = new Map<number, Match>();
	for (const [layerId, views] of featuresOfLayers(db, [...visible.keys()])) {
		const layer = visible.get(layerId);
		if (!layer) continue;
		for (const view of views) {
			const known = listed.get(view.id);
			if (!known || view.layerId === layerId)
				listed.set(view.id, { view, layer });
		}
	}
	const areas = new Map<number, { geometry: unknown; dimensionId: number }>();
	for (const { view, layer } of listed.values())
		if (view.type === "polygon")
			areas.set(view.id, {
				geometry: view.geometry,
				dimensionId: layer.dimensionId,
			});
	const ctx: FilterContext = {
		layerOf: (id) => {
			const layer = visible.get(id);
			return layer
				? {
						name: layer.name,
						color: dyeOf(layer.color, "red"),
						dimensionId: layer.dimensionId,
					}
				: undefined;
		},
		areaOf: (id) => areas.get(id),
		now: Date.now(),
	};
	return [...listed.values()].filter(
		({ view }) =>
			!filter ||
			filter.test(
				{ ...view, color: view.color as Dye | null } as FilterFeature,
				ctx,
			),
	);
}

const isPoint = (p: unknown): p is Point =>
	Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number";

/** The points that make up a feature: a pin's point, every vertex of a line, every corner of an area. */
export function pointsOf(f: Pick<FeatureView, "type" | "geometry">): Point[] {
	if (f.type === "pin") return isPoint(f.geometry) ? [f.geometry] : [];
	if (f.type === "line")
		return linePaths(f.geometry as LineGeometry)
			.flat()
			.filter(isPoint);
	return Array.isArray(f.geometry) ? f.geometry.filter(isPoint) : [];
}

/** The box around some points: the least and greatest coordinates. */
function boxOf(points: Point[]) {
	let minX = Number.POSITIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;
	for (const [x, z] of points) {
		minX = Math.min(minX, x);
		minZ = Math.min(minZ, z);
		maxX = Math.max(maxX, x);
		maxZ = Math.max(maxZ, z);
	}
	return { minX, minZ, maxX, maxZ };
}

/** The centre of a feature's bounding box, in whole blocks (a pin's point is its own centre). */
function centreOf(points: Point[]): [number, number] {
	if (points.length === 0) return [0, 0];
	const box = boxOf(points);
	return [
		Math.round((box.minX + box.maxX) / 2),
		Math.round((box.minZ + box.maxZ) / 2),
	];
}

function rowOf({ view, layer }: Match): DirectiveFeature {
	return {
		id: view.id,
		name: view.name,
		type: view.type,
		dimension: layer.dimension,
		layer: { id: layer.id, name: layer.name, color: layer.color },
		owner: view.owner,
		builders: view.builders,
		coordinates: centreOf(pointsOf(view)),
		page: view.page,
		summary: view.page ? view.page.summary : parseBody(view.popup).summary,
	};
}

const compareText = (a: string, b: string) => {
	const x = a.toLowerCase();
	const y = b.toLowerCase();
	return x < y ? -1 : x > y ? 1 : 0;
};

const TEXT_OF: Record<
	Exclude<DirectiveColumn, "coordinates">,
	(r: DirectiveFeature) => string
> = {
	name: (r) => r.name,
	owner: (r) => r.owner?.name ?? "",
	builders: (r) => r.builders.map((b) => b.name).join(", "),
	layer: (r) => r.layer.name,
	page: (r) => r.page?.title ?? "",
	summary: (r) => r.summary,
};

/** Orders rows by a column, then by id (so the order is always the same). */
function compareBy(column: DirectiveColumn) {
	return (a: DirectiveFeature, b: DirectiveFeature) => {
		const first =
			column === "coordinates"
				? a.coordinates[0] - b.coordinates[0] ||
					a.coordinates[1] - b.coordinates[1]
				: compareText(TEXT_OF[column](a), TEXT_OF[column](b));
		return first || a.id - b.id;
	};
}

/**
 * The `features` directive: the features that match `filter` in `dimension` (or in all), as rows
 * with the chosen `columns` (echoed, the client draws them), sorted by `sort`, at most
 * MAX_DIRECTIVE_ROWS of them. Attributes: `filter`, `dimension`, `columns` (a comma list of
 * DIRECTIVE_COLUMNS), `sort` (a column, default `name`).
 */
export function featuresDirective(
	db: Db,
	viewer: Viewer,
	attrs: DirectiveAttributes,
): DirectiveResult<FeaturesDirectiveData> {
	const f = filterOf(attrs);
	if (!f.ok) return f.result;
	const dim = namedDimension(db, attrs);
	if (!dim.ok) return dim.result;
	const cols = wordsOf(
		attrs,
		"columns",
		DIRECTIVE_COLUMNS,
		DEFAULT_DIRECTIVE_COLUMNS,
	);
	if (!cols.ok) return cols.result;
	const sort = wordOf(attrs, "sort", DIRECTIVE_COLUMNS, "name");
	if (!sort.ok) return sort.result;

	const rows = matchingFeatures(db, viewer, dim.dimension?.id, f.filter)
		.map(rowOf)
		.sort(compareBy(sort.word));
	return {
		ok: true,
		data: {
			columns: cols.words,
			sort: sort.word,
			rows: rows.slice(0, MAX_DIRECTIVE_ROWS),
			total: rows.length,
			truncated: rows.length > MAX_DIRECTIVE_ROWS,
		},
	};
}

/** The `pages` directive's sorts, and the default one. */
const PAGE_SORTS = ["title", "updated"] as const;

/**
 * The `pages` directive: the live pages that match a page filter (the same filter as
 * `GET /pages`), by `sort` (`title` by default, or `updated`, newest first), at most `limit`
 * (default and maximum MAX_DIRECTIVE_ROWS).
 */
export function pagesDirective(
	db: Db,
	attrs: DirectiveAttributes,
): DirectiveResult<PagesDirectiveData> {
	const parsed = parsePageFilter(attrs.filter ?? "");
	if (!parsed.ok) return invalidFilter(parsed.error, parsed.at);
	const sort = wordOf(attrs, "sort", PAGE_SORTS, "title");
	if (!sort.ok) return sort.result;
	const limitText = given(attrs, "limit");
	const limit =
		limitText === undefined ? MAX_DIRECTIVE_ROWS : Number(limitText);
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DIRECTIVE_ROWS)
		return invalidAttribute(
			"limit",
			`The limit is a number from 1 to ${MAX_DIRECTIVE_ROWS}.`,
		);

	const match = { q: "", filter: parsed.terms, sort: sort.word };
	const { rows } = searchPages(db, { ...match, limit, offset: 0 });
	const total = countPages(db, match);
	return {
		ok: true,
		data: { pages: rows, total, truncated: total > rows.length },
	};
}

type Bounds = { minX: number; minZ: number; maxX: number; maxZ: number };

/** The most blocks an area of a map may span on a side. */
const MAX_AREA_SIDE = 100_000;
/** The half side of the square around `x`, `z` when no `radius` is given. */
const DEFAULT_RADIUS = 64;

const whole = (text: string) => (/^-?\d+$/.test(text) ? Number(text) : null);

/**
 * The area an attribute names: `area="x1,z1,x2,z2"` (two corners), or `x` and `z` with an optional
 * `radius` (a square around the point). Undefined when it names none.
 */
function areaOf(
	attrs: DirectiveAttributes,
):
	| { ok: true; bounds: Bounds | undefined }
	| { ok: false; result: DirectiveResult<never> } {
	const area = given(attrs, "area");
	if (area !== undefined) {
		const n = area.split(",").map((p) => whole(p.trim()));
		if (n.length !== 4 || n.some((v) => v === null))
			return {
				ok: false,
				result: invalidAttribute(
					"area",
					"An area is two corners in blocks: x1,z1,x2,z2.",
				),
			};
		const [x1, z1, x2, z2] = n as number[];
		return checked({
			minX: Math.min(x1!, x2!),
			minZ: Math.min(z1!, z2!),
			maxX: Math.max(x1!, x2!),
			maxZ: Math.max(z1!, z2!),
		});
	}
	const xText = given(attrs, "x");
	const zText = given(attrs, "z");
	if (xText === undefined && zText === undefined)
		return { ok: true, bounds: undefined };
	const x = xText === undefined ? null : whole(xText);
	const z = zText === undefined ? null : whole(zText);
	if (x === null || z === null)
		return {
			ok: false,
			result: invalidAttribute(
				x === null ? "x" : "z",
				"Give both x and z, as whole numbers of blocks.",
			),
		};
	const radiusText = given(attrs, "radius");
	const r = radiusText === undefined ? DEFAULT_RADIUS : whole(radiusText);
	if (r === null || r < 1)
		return {
			ok: false,
			result: invalidAttribute("radius", "The radius is a number of blocks."),
		};
	return checked({ minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r });
}

function checked(bounds: Bounds) {
	const side = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
	if (side === 0 || side > MAX_AREA_SIDE)
		return {
			ok: false as const,
			result: invalidAttribute(
				"area",
				`An area is from 1 to ${MAX_AREA_SIDE} blocks on a side.`,
			),
		};
	return { ok: true as const, bounds };
}

/** Whether any point of a feature is in the bounds. */
const touches = (view: FeatureView, b: Bounds) =>
	pointsOf(view).some(
		([x, z]) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ,
	);

/** Where a map is framed: the padded box around the points, and the view that shows it. */
export type Frame = {
	bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
	x: number;
	z: number;
	zoom: number;
};

/**
 * The frame around some points: the box around them with padding, the centre of that box in
 * whole blocks, and the zoom that fits the box in a picture of `size` (never beyond `maxZoom`).
 */
export function frameOf(
	points: Point[],
	size: { width: number; height: number },
	maxZoom: number,
): Frame {
	const box = boxOf(points);
	const pad = Math.max(
		MIN_PADDING,
		Math.ceil(
			PADDING_SHARE * Math.max(box.maxX - box.minX, box.maxZ - box.minZ),
		),
	);
	return frameOfBounds(
		{
			minX: box.minX - pad,
			minZ: box.minZ - pad,
			maxX: box.maxX + pad,
			maxZ: box.maxZ + pad,
		},
		size,
		maxZoom,
	);
}

/** The frame that shows exactly these bounds in a picture of `size`. */
function frameOfBounds(
	bounds: Bounds,
	size: { width: number; height: number },
	maxZoom: number,
): Frame {
	// A view's scale is 2^-zoom screen pixels per block; the smallest zoom that fits is the one
	// that rounds up to two decimals.
	const scale = Math.min(
		size.width / (bounds.maxX - bounds.minX),
		size.height / (bounds.maxZ - bounds.minZ),
	);
	const zoom = Math.min(
		Math.max(Math.ceil(-Math.log2(scale) * 100) / 100, MIN_ZOOM),
		maxZoom,
	);
	return {
		bounds,
		x: Math.round((bounds.minX + bounds.maxX) / 2),
		z: Math.round((bounds.minZ + bounds.maxZ) / 2),
		zoom,
	};
}

/**
 * The view query that frames some points in a dimension, as the preview and the map read it, with
 * the feature filter when there is one, and the padded bounds it frames.
 */
export function framedView(
	dimension: string,
	points: Point[] | Bounds,
	filter: string,
	maxZoom: number,
) {
	const size = { width: PREVIEW_W, height: PREVIEW_H };
	const frame = Array.isArray(points)
		? frameOf(points, size, maxZoom)
		: frameOfBounds(points, size, maxZoom);
	const view = new URLSearchParams({
		dim: dimension,
		x: String(frame.x),
		z: String(frame.z),
		zoom: String(frame.zoom),
	});
	if (filter !== "") view.set("filter", filter);
	return { bounds: frame.bounds, view };
}

/**
 * The `map` directive: the features that match `filter` in `dimension` (default: the map's
 * default dimension, as the preview uses). It answers the padded bounds, the ids of the features
 * (at most MAX_DIRECTIVE_ROWS, by id), a picture of them (the preview framed on the bounds, with
 * only the matching features drawn: the filter is what highlights them) and the map opened there
 * with the filter. Without matches the bounds, picture and map are null.
 */
export function mapDirective(
	db: Db,
	viewer: Viewer,
	maxZoom: number,
	attrs: DirectiveAttributes,
): DirectiveResult<MapDirectiveData> {
	const f = filterOf(attrs);
	if (!f.ok) return f.result;
	const named = namedDimension(db, attrs);
	if (!named.ok) return named.result;
	const dimension = named.dimension ?? defaultDimension(db);
	if (!dimension) return fail(404, "dimension not found");
	const area = areaOf(attrs);
	if (!area.ok) return area.result;
	const inArea = area.bounds;
	const matches = matchingFeatures(db, viewer, dimension.id, f.filter).filter(
		(m) => inArea === undefined || touches(m.view, inArea),
	);
	const ids = matches.map((m) => m.view.id).sort((a, b) => a - b);
	const base = {
		dimension: dimension.slug,
		featureIds: ids.slice(0, MAX_DIRECTIVE_ROWS),
		total: ids.length,
		truncated: ids.length > MAX_DIRECTIVE_ROWS,
	};
	const filterText = (attrs.filter ?? "").trim();
	if (inArea !== undefined) {
		const { bounds, view } = framedView(
			dimension.slug,
			inArea,
			filterText,
			maxZoom,
		);
		return {
			ok: true,
			data: {
				...base,
				bounds,
				imageUrl: `/api/preview.png?${view}`,
				mapUrl: `${VIEWER_PATH}?${view}`,
			},
		};
	}
	if (ids.length === 0)
		return {
			ok: true,
			data: { ...base, bounds: null, imageUrl: null, mapUrl: null },
		};

	const points = matches.flatMap((m) => pointsOf(m.view));
	if (points.length === 0)
		return {
			ok: true,
			data: { ...base, bounds: null, imageUrl: null, mapUrl: null },
		};
	const { bounds, view } = framedView(
		dimension.slug,
		points,
		filterText,
		maxZoom,
	);
	return {
		ok: true,
		data: {
			...base,
			bounds,
			imageUrl: `/api/preview.png?${view}`,
			mapUrl: `${VIEWER_PATH}?${view}`,
		},
	};
}

/** What a `count` directive counts, and the default. */
const COUNT_OF = ["features", "pages"] as const;

/**
 * The `count` directive: how many features match `filter` (in `dimension`, and in an `area` when
 * one is given, as for `map`), or with `of=pages` how many live pages match the page filter.
 */
export function countDirective(
	db: Db,
	viewer: Viewer,
	attrs: DirectiveAttributes,
): DirectiveResult<CountDirectiveData> {
	const of = wordOf(attrs, "of", COUNT_OF, "features");
	if (!of.ok) return of.result;
	if (of.word === "pages") {
		const parsed = parsePageFilter(attrs.filter ?? "");
		if (!parsed.ok) return invalidFilter(parsed.error, parsed.at);
		const count = countPages(db, {
			q: "",
			filter: parsed.terms,
			sort: "title",
		});
		return { ok: true, data: { of: "pages", count } };
	}
	const f = filterOf(attrs);
	if (!f.ok) return f.result;
	const dim = namedDimension(db, attrs);
	if (!dim.ok) return dim.result;
	const area = areaOf(attrs);
	if (!area.ok) return area.result;
	const inArea = area.bounds;
	if (inArea !== undefined && dim.dimension === undefined)
		return invalidAttribute(
			"dimension",
			"Name the dimension of the area, e.g. dimension=overworld.",
		);
	const count = matchingFeatures(
		db,
		viewer,
		dim.dimension?.id,
		f.filter,
	).filter((m) => inArea === undefined || touches(m.view, inArea)).length;
	return { ok: true, data: { of: "features", count } };
}
