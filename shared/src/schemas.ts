import * as z from "zod/mini";
import { MAX_SECTION } from "./pageLinks";
import { MIN_ZOOM } from "./view";
import { MAX_TITLE } from "./wiki/limits";

export const roleSchema = z.enum(["viewer", "editor", "moderator", "owner"]);
export type Role = z.infer<typeof roleSchema>;

/** Id of a user who has logged in once. */
export const userIdSchema = z
	.string()
	.check(
		z.minLength(1),
		z.describe("Id of the user, who must have logged in at least once"),
	);

export const nonEmpty = (o: object) => Object.keys(o).length > 0;

/** Longest name of a map, dimension, layer, token or feature. */
export const MAX_NAME = 100;

export const MAX_COORD = 30_000_000;

export const blockCoord = z
	.int()
	.check(z.minimum(-MAX_COORD), z.maximum(MAX_COORD));

export const coordSchema = z.object({ x: blockCoord, z: blockCoord });

/**
 * How far past MAX_COORD (the world border) an upload may be placed, so that builds at the border
 * can be uploaded together with the ground around them.
 */
export const UPLOAD_COORD_MARGIN = 100_000;
export const MAX_UPLOAD_COORD = MAX_COORD + UPLOAD_COORD_MARGIN;

const uploadCoord = z
	.int()
	.check(z.minimum(-MAX_UPLOAD_COORD), z.maximum(MAX_UPLOAD_COORD));

export const uploadCoordsSchema = z.array(
	z.object({ x: uploadCoord, z: uploadCoord }),
);

/** Where each uploaded file came from, folders included: the export date is read from it. */
export const uploadPathSchema = z.string().check(z.maxLength(1000));
export const uploadPathsSchema = z.array(uploadPathSchema);

const slugSchema = z
	.string()
	.check(
		z.minLength(1),
		z.maxLength(40),
		z.regex(/^[a-z0-9][a-z0-9_-]*$/, "lowercase letters, digits, - and _ only"),
	);

const entityName = z
	.string()
	.check(z.trim(), z.minLength(1), z.maxLength(MAX_NAME));

export const updateMapSchema = z
	.object({
		name: z.optional(entityName.check(z.describe("Map name"))),
		maintenance: z.optional(
			z
				.boolean()
				.check(
					z.describe(
						"Maintenance mode: the map is read-only for everyone but owners",
					),
				),
		),
	})
	.check(z.refine(nonEmpty, "nothing to update"));

/**
 * Overworld blocks per block of the dimension (1 for the overworld, 8 for the Nether).
 * null: the coordinates cannot be mapped to other dimensions (the End).
 */
export const dimensionScaleSchema = z
	.nullable(z.number().check(z.positive(), z.maximum(1_000_000)))
	.check(
		z.describe(
			"Overworld blocks per block of the dimension, such as 8 for the Nether; `null` if its coordinates cannot be mapped to other dimensions (such as the End)",
		),
	);

/** Picks the dimension's block icon and the interface colours while it is shown. */
export const DIMENSION_THEMES = [
	"overworld",
	"nether",
	"end",
	"unknown",
] as const;
export const dimensionThemeSchema = z
	.enum(DIMENSION_THEMES)
	.check(
		z.describe(
			"Picks the dimension's block icon and the interface colours while it is shown",
		),
	);
export type DimensionTheme = z.infer<typeof dimensionThemeSchema>;

/** The theme a dimension most likely wants, from its slug. */
export function guessDimensionTheme(slug: string): DimensionTheme {
	if (slug.includes("nether")) return "nether";
	if (slug.includes("end")) return "end";
	return "overworld";
}

/**
 * How Xaero's Minimap names the dimension in a shared waypoint ("Internal-<id>"): dim%0 for the
 * overworld, dim%-1 for the Nether, dim%1 for the End. A colon would end the field early.
 */
export const xaeroDimensionSchema = z
	.string()
	.check(
		z.trim(),
		z.minLength(1),
		z.maxLength(100),
		z.regex(/^[^:\s]+$/, "no colons or spaces"),
		z.describe(
			"How Xaero's Minimap names the dimension in a shared waypoint: `dim%0` for the Overworld, `dim%-1` for the Nether, `dim%1` for the End",
		),
	);

/** The Xaero dimension id a dimension most likely has, from its theme. */
export function guessXaeroDimension(theme: DimensionTheme): string {
	if (theme === "nether") return "dim%-1";
	if (theme === "end") return "dim%1";
	return "dim%0";
}

/**
 * Low resolution tiles around spawn (0, 0) that viewers load in the background and keep, so
 * there is always something to show there. Tile level n is 1/2^n resolution; radius is in blocks
 * of the dimension.
 */
export const preloadRingSchema = z.object({
	level: z
		.int()
		.check(
			z.minimum(0),
			z.maximum(12),
			z.describe("Tile level, where level `n` has 1/2^n resolution"),
		),
	radius: z
		.int()
		.check(
			z.minimum(0),
			z.maximum(MAX_COORD),
			z.describe("Distance from (0, 0) in dimension blocks"),
		),
});
export type PreloadRing = z.infer<typeof preloadRingSchema>;
export const dimensionPreloadSchema = z
	.array(preloadRingSchema)
	.check(
		z.maxLength(8),
		z.describe(
			"Low-resolution tiles around spawn (0, 0) that viewers load in the background and keep (at most 8 rings)",
		),
	);

export const DEFAULT_PRELOAD: PreloadRing[] = [
	{ level: 2, radius: 2048 },
	{ level: 3, radius: 8192 },
	{ level: 4, radius: 16384 },
];

export const createDimensionSchema = z.object({
	slug: slugSchema.check(
		z.describe(
			"Short unique name used in URLs: lowercase letters, digits, `-` and `_`, at most 40 characters",
		),
	),
	name: entityName.check(z.describe("Display name")),
	scale: z.optional(dimensionScaleSchema),
	theme: z.optional(
		dimensionThemeSchema.check(
			z.describe(
				"Picks the block icon and the interface colours while the dimension is shown; defaults to a guess from the slug",
			),
		),
	),
	preload: z.optional(
		dimensionPreloadSchema.check(
			z.describe(
				"Low-resolution tiles around spawn (0, 0) that viewers load in the background and keep, at most 8 rings; defaults to level 2 to 2048 blocks, level 3 to 8192 and level 4 to 16384",
			),
		),
	),
	xaeroDimension: z.optional(
		xaeroDimensionSchema.check(
			z.describe(
				"How Xaero's Minimap names the dimension in a shared waypoint, such as `dim%0` for the Overworld; defaults to a guess from the theme",
			),
		),
	),
});

export const updateDimensionSchema = z
	.object({
		name: z.optional(entityName.check(z.describe("Display name"))),
		sortOrder: z.optional(
			z
				.int()
				.check(z.describe("Position in the list of dimensions, lowest first")),
		),
		archived: z.optional(
			z
				.boolean()
				.check(
					z.describe(
						"Whether the dimension is archived; archived dimensions refuse uploads and can be deleted",
					),
				),
		),
		scale: z.optional(dimensionScaleSchema),
		theme: z.optional(dimensionThemeSchema),
		preload: z.optional(dimensionPreloadSchema),
		xaeroDimension: z.optional(xaeroDimensionSchema),
	})
	.check(z.refine(nonEmpty, "nothing to update"));

/** Most layers a shared view can list. */
export const MAX_SHARED_LAYERS = 500;

/** Longest feature filter text accepted (also the limit for shared links). */
export const MAX_FILTER_LENGTH = 500;

/**
 * A view saved behind a short link: where the camera is, in which dimension, as of which
 * revision (none: the latest), which layers are shown (none listed: each layer's default), and
 * which feature filter applies (none: all features).
 */
export const shareViewSchema = z.object({
	dim: slugSchema.check(z.describe("Slug of the dimension")),
	x: blockCoord.check(z.describe("X of the centre of the view, in blocks")),
	z: blockCoord.check(z.describe("Z of the centre of the view, in blocks")),
	zoom: z
		.number()
		.check(
			z.minimum(MIN_ZOOM),
			z.maximum(64),
			z.describe(
				"Zoom level: CSS pixels per block is 2^-zoom, so 0 is 1:1 and negative values zoom in",
			),
		),
	rev: z.optional(
		z
			.int()
			.check(
				z.minimum(0),
				z.describe(
					"Revision number to show the map as of; omitted or beyond the head revision: the latest",
				),
			),
	),
	layers: z.optional(
		z
			.array(z.int().check(z.positive()))
			.check(
				z.maxLength(MAX_SHARED_LAYERS),
				z.describe(
					"Ids of the layers shown; omitted: each layer's default, empty: none",
				),
			),
	),
	filter: z.optional(
		z
			.string()
			.check(
				z.trim(),
				z.minLength(1),
				z.maxLength(MAX_FILTER_LENGTH),
				z.describe(
					"Feature filter text, as typed in the map's Filter panel; omitted: no filter",
				),
			),
	),
	page: z.optional(
		z
			.string()
			.check(
				z.trim(),
				z.minLength(1),
				z.maxLength(MAX_TITLE),
				z.describe(
					"Title or slug of the wiki page shown beside the map; omitted: no page",
				),
			),
	),
	section: z.optional(
		z
			.string()
			.check(
				z.trim(),
				z.minLength(1),
				z.maxLength(MAX_SECTION),
				z.describe("Heading of that page to show; omitted: the whole page"),
			),
	),
});
export type ShareView = z.infer<typeof shareViewSchema>;

/** Roles stored for a member. Everyone logged in is an editor and everyone else a viewer without one. */
export const memberRoleSchema = z.enum(["moderator", "owner"]);
export type MemberRole = z.infer<typeof memberRoleSchema>;

export const setMemberSchema = z.object({
	userId: userIdSchema,
	role: memberRoleSchema.check(z.describe("Role to assign")),
});

export const updateMemberSchema = z.object({
	role: memberRoleSchema.check(z.describe("New role")),
});

export const DEFAULT_TOKEN_EXPIRY_DAYS = 180;
export const MAX_TOKEN_EXPIRY_DAYS = 3650;
export const MAX_TOKENS_PER_USER = 25;

/**
 * What an API token may do, on top of its owner's role:
 * - read: see what the owner sees (private layers, their role); without it GETs are anonymous
 * - upload: upload Xaero exports and delete your own uploads
 * - features: create and edit layers, pins, lines and areas, and share layers
 * - wiki: create, edit, delete and restore wiki pages
 * - moderate: use moderator powers (delete any upload, restore features, edit dimensions)
 * - manage: use owner powers (members, map invites, map settings); implies moderate
 */
export const TOKEN_SCOPES = [
	"read",
	"upload",
	"features",
	"wiki",
	"moderate",
	"manage",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export const DEFAULT_TOKEN_SCOPES: TokenScope[] = [
	"read",
	"upload",
	"features",
];

/** Sorted, without duplicates, and with the scopes that `manage` implies. */
export function normalizeScopes(scopes: readonly TokenScope[]): TokenScope[] {
	const set = new Set(scopes);
	if (set.has("manage")) set.add("moderate");
	return TOKEN_SCOPES.filter((s) => set.has(s));
}

export const createTokenSchema = z.object({
	name: entityName.check(z.describe("Name to identify the token by")),
	expiresInDays: z
		._default(
			z.nullable(z.int().check(z.minimum(1), z.maximum(MAX_TOKEN_EXPIRY_DAYS))),
			DEFAULT_TOKEN_EXPIRY_DAYS,
		)
		.check(
			z.describe(
				`Days until the token expires, default ${DEFAULT_TOKEN_EXPIRY_DAYS}; \`null\` never expires`,
			),
		),
	scopes: z
		.pipe(
			z._default(
				z.array(z.enum(TOKEN_SCOPES)).check(z.minLength(1)),
				DEFAULT_TOKEN_SCOPES,
			),
			z.transform((scopes: TokenScope[]) => normalizeScopes(scopes)),
		)
		.check(
			z.describe(
				"What the token may do, within its owner's role (default: `read`, `upload` and `features`; `manage` implies `moderate`)",
			),
		),
});

export const STATS_RANGES = ["all", "30d", "7d", "3d", "1d"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const statsQuerySchema = z.object({
	range: z
		._default(z.enum(STATS_RANGES), "all")
		.check(z.describe("Period to count, ending now; `all` covers all time")),
});

export const ADMIN_STATS_RANGES = [
	"1h",
	"6h",
	"24h",
	"7d",
	"30d",
	"90d",
	"all",
] as const;
export type AdminStatsRange = (typeof ADMIN_STATS_RANGES)[number];

export const adminStatsQuerySchema = z.object({
	range: z
		._default(z.enum(ADMIN_STATS_RANGES), "7d")
		.check(z.describe("Period to cover, ending now; `all` covers all time")),
});
