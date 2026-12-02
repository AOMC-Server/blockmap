import {
	DEFAULT_PRELOAD,
	DIMENSION_THEMES,
	FEATURE_TYPES,
	type FeatureStyle,
	inviteRoleSchema,
	layerRoleSchema,
	layerVisibilitySchema,
	memberRoleSchema,
	type PreloadRing,
	TOKEN_SCOPES,
	type TokenScope,
} from "@blockmap/shared";
import { sql } from "drizzle-orm";
import {
	type AnySQLiteColumn,
	blob,
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** The values of a zod enum, as drizzle wants them. */
const options = <T extends string>(schema: { options: T[] }) =>
	schema.options as [T, ...T[]];
const id = () => integer("id").primaryKey({ autoIncrement: true });
const bool = (name: string) => integer(name, { mode: "boolean" });
const createdAt = () =>
	integer("created_at")
		.notNull()
		.$defaultFn(() => Date.now());

export const users = sqliteTable("users", {
	id: text("id").primaryKey(),
	username: text("username").notNull(),
	avatarUrl: text("avatar_url"),
	createdAt: createdAt(),
	lastLoginAt: integer("last_login_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
	id: text("id").primaryKey(), // sha256 of the cookie value
	userId: text("user_id")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	expiresAt: integer("expires_at").notNull(),
});

export const apiTokens = sqliteTable("api_tokens", {
	id: id(),
	userId: text("user_id")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	name: text("name").notNull(),
	tokenHash: text("token_hash").notNull().unique(),
	createdAt: createdAt(),
	lastUsedAt: integer("last_used_at"),
	/** null = never expires. */
	expiresAt: integer("expires_at"),
	/** See TOKEN_SCOPES. Tokens from before scopes existed have all of them. */
	scopes: text("scopes", { mode: "json" })
		.$type<TokenScope[]>()
		.notNull()
		.default([...TOKEN_SCOPES]),
});

/** The one map this server hosts: a single row, created on first boot. */
export const mapInfo = sqliteTable("map_info", {
	id: integer("id").primaryKey(),
	name: text("name").notNull(),
	tileSize: integer("tile_size").notNull(),
	headRev: integer("head_rev").notNull().default(0),
	/** Bumped when history is rewritten (an upload is deleted or inserted before newer ones), so cached tiles are not reused. */
	epoch: integer("epoch").notNull().default(0),
	/** Read only for everyone but owners. */
	maintenance: bool("maintenance").notNull().default(false),
	/** Set when the tile history must be rebuilt from the uploads' patches; queued on boot. */
	rebuildPending: bool("recompute_pending").notNull().default(false),
	/** The wiki's front page; null: none chosen. */
	homePageId: integer("home_page_id").references(() => pages.id),
	createdAt: createdAt(),
});

/** Explicit roles. Everyone else is an implicit editor (logged in) or viewer (anonymous). */
export const members = sqliteTable("members", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	role: text("role", { enum: options(memberRoleSchema) }).notNull(),
	createdAt: createdAt(),
});

export const pendingOwners = sqliteTable("pending_owners", {
	discordId: text("discord_id").primaryKey(),
});

export const dimensions = sqliteTable("dimensions", {
	id: id(),
	slug: text("slug").notNull().unique(),
	name: text("name").notNull(),
	sortOrder: integer("sort_order").notNull().default(0),
	archived: bool("archived").notNull().default(false),
	/**
	 * Blocks of the reference dimension (the overworld, scale 1) that one block of this
	 * dimension spans: 8 for the Nether. null means the coordinates are not comparable
	 * with other dimensions (the End).
	 */
	scale: real("scale"),
	/** Block icon and interface colours; see DIMENSION_THEMES. */
	theme: text("theme", { enum: DIMENSION_THEMES })
		.notNull()
		.default("overworld"),
	/** Low resolution tiles viewers keep loaded around spawn; see preloadRingSchema. */
	preload: text("preload", { mode: "json" })
		.$type<PreloadRing[]>()
		.notNull()
		.default(DEFAULT_PRELOAD),
	/** How Xaero's Minimap names the dimension in shared waypoints; see xaeroDimensionSchema. */
	xaeroDimension: text("xaero_dimension").notNull().default("dim%0"),
	createdAt: createdAt(),
});

export const revisions = sqliteTable(
	"revisions",
	{
		id: id(),
		/** The upload's place in the history: 1 for the oldest export, no gaps. Assigned when published. */
		rev: integer("rev").unique(),
		/** Sort key of the export (its time * 1024, ties by publish order); never changes. Assigned when published. */
		seq: integer("seq").unique(),
		kind: text("kind", { enum: ["upload"] }).notNull(),
		dimensionId: integer("dimension_id").references(() => dimensions.id),
		authorId: text("author_id")
			.notNull()
			.references(() => users.id),
		status: text("status", {
			enum: ["pending", "processing", "done", "failed"],
		})
			.notNull()
			.default("pending"),
		error: text("error"),
		/** The internal error behind a failure that is not the uploader's doing; shown to moderators only. */
		errorDetail: text("error_detail"),
		bboxMinX: integer("bbox_min_x"),
		bboxMinZ: integer("bbox_min_z"),
		bboxMaxX: integer("bbox_max_x"),
		bboxMaxZ: integer("bbox_max_z"),
		fileCount: integer("file_count").notNull().default(0),
		/** Sent by the in-game mod (its User-Agent matched MOD_USER_AGENTS); for statistics only. */
		viaMod: bool("via_mod").notNull().default(false),
		createdAt: createdAt(),
		/** When the uploaded export was made (from its file name); null = when it was uploaded. */
		exportedAt: integer("exported_at"),
		completedAt: integer("completed_at"),
	},
	(t) => [
		index("revisions_dimension_status").on(t.dimensionId, t.status),
		index("revisions_author").on(t.authorId),
	],
);

export const uploadPatches = sqliteTable(
	"upload_patches",
	{
		revisionId: integer("revision_id")
			.notNull()
			.references(() => revisions.id, { onDelete: "cascade" }),
		tileX: integer("tile_x").notNull(),
		tileY: integer("tile_y").notNull(),
		blobHash: text("blob_hash").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.revisionId, t.tileX, t.tileY] }),
		index("upload_patches_tile").on(t.tileX, t.tileY),
	],
);

/** The files an upload was made of, so sending the same file again can be skipped. */
export const uploadFiles = sqliteTable(
	"upload_files",
	{
		revisionId: integer("revision_id")
			.notNull()
			.references(() => revisions.id, { onDelete: "cascade" }),
		dimensionId: integer("dimension_id")
			.notNull()
			.references(() => dimensions.id, { onDelete: "cascade" }),
		x: integer("x").notNull(),
		z: integer("z").notNull(),
		/** sha256 of the PNG as sent. */
		hash: text("hash").notNull(),
	},
	(t) => [
		index("upload_files_dimension_hash").on(t.dimensionId, t.hash),
		index("upload_files_revision").on(t.revisionId),
	],
);

export const tileVersions = sqliteTable(
	"tile_versions",
	{
		dimensionId: integer("dimension_id")
			.notNull()
			.references(() => dimensions.id, { onDelete: "cascade" }),
		zoom: integer("zoom").notNull(),
		tileX: integer("tile_x").notNull(),
		tileY: integer("tile_y").notNull(),
		/** The `seq` of the upload that made this version. */
		seq: integer("seq").notNull(),
		blobHash: text("blob_hash"), // null = empty tile from this seq on
	},
	(t) => [
		primaryKey({ columns: [t.dimensionId, t.zoom, t.tileX, t.tileY, t.seq] }),
	],
);

/** Where a history rebuild writes the new tile_versions before swapping them in. */
export const tileVersionsRebuild = sqliteTable(
	"tile_versions_rebuild",
	{
		dimensionId: integer("dimension_id").notNull(),
		zoom: integer("zoom").notNull(),
		tileX: integer("tile_x").notNull(),
		tileY: integer("tile_y").notNull(),
		seq: integer("seq").notNull(),
		blobHash: text("blob_hash"),
	},
	(t) => [
		primaryKey({ columns: [t.dimensionId, t.zoom, t.tileX, t.tileY, t.seq] }),
	],
);

export const layers = sqliteTable(
	"layers",
	{
		id: id(),
		dimensionId: integer("dimension_id")
			.notNull()
			.references(() => dimensions.id),
		name: text("name").notNull(),
		color: text("color").notNull(),
		hiddenByDefault: bool("hidden_by_default").notNull().default(false),
		/** How the lines and areas of the layer are drawn unless they say otherwise; null: the defaults. */
		style: text("style", { mode: "json" }).$type<FeatureStyle>(),
		visibility: text("visibility", { enum: options(layerVisibilitySchema) })
			.notNull()
			.default("public"),
		sortOrder: integer("sort_order").notNull().default(0),
		/** The wiki page about the layer, and the section of it (a heading's anchor); the section is null for the whole page. */
		pageId: integer("page_id").references(() => pages.id),
		pageSection: text("page_section"),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
		deletedAt: integer("deleted_at"),
	},
	(t) => [index("layers_dimension").on(t.dimensionId)],
);

export const layerMembers = sqliteTable(
	"layer_members",
	{
		layerId: integer("layer_id")
			.notNull()
			.references(() => layers.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		role: text("role", { enum: options(layerRoleSchema) }).notNull(),
	},
	(t) => [primaryKey({ columns: [t.layerId, t.userId] })],
);

export const features = sqliteTable(
	"features",
	{
		id: id(),
		layerId: integer("layer_id")
			.notNull()
			.references(() => layers.id, { onDelete: "cascade" }),
		/** Position in the layer (lower first). Not versioned: reordering is not an edit of the feature. */
		sortOrder: integer("sort_order").notNull().default(0),
		createdAt: createdAt(),
	},
	(t) => [index("features_layer_order").on(t.layerId, t.sortOrder)],
);

/**
 * The layers besides its home that a feature is shown in now; kept in step with the features'
 * latest revisions by insertRevision.
 */
export const featureLayers = sqliteTable(
	"feature_layers",
	{
		featureId: integer("feature_id")
			.notNull()
			.references(() => features.id, { onDelete: "cascade" }),
		layerId: integer("layer_id")
			.notNull()
			.references(() => layers.id, { onDelete: "cascade" }),
	},
	(t) => [
		primaryKey({ columns: [t.featureId, t.layerId] }),
		index("feature_layers_layer").on(t.layerId),
	],
);

export const featureRevisions = sqliteTable(
	"feature_revisions",
	{
		id: id(),
		featureId: integer("feature_id")
			.notNull()
			.references(() => features.id, { onDelete: "cascade" }),
		authorId: text("author_id")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
		deleted: bool("deleted").notNull().default(false),
		/** The layer the feature is in as of this revision; features.layer_id is the current one. */
		layerId: integer("layer_id")
			.notNull()
			.references(() => layers.id),
		type: text("type", { enum: FEATURE_TYPES }).notNull(),
		name: text("name").notNull(),
		popup: text("popup").notNull().default(""),
		color: text("color"),
		/** How a line or an area is drawn; null: the defaults. */
		style: text("style", { mode: "json" }).$type<FeatureStyle>(),
		geometry: text("geometry", { mode: "json" }).notNull(),
		/** The other layers the feature is shown in, as of this revision; `layer_id` is its home. */
		alsoIn: text("also_in", { mode: "json" })
			.$type<number[]>()
			.notNull()
			.default([]),
		/** The player who owns the build or land, as of this revision. */
		ownerId: integer("owner_player_id").references(() => players.id),
		/** Ids of the other players who built it. */
		builderIds: text("builder_ids", { mode: "json" })
			.$type<number[]>()
			.notNull()
			.default([]),
		/** The wiki page the feature links to, as of this revision, and the section of it (a heading's anchor). */
		pageId: integer("page_id").references(() => pages.id),
		pageSection: text("page_section"),
	},
	(t) => [
		index("feature_revisions_feature").on(t.featureId, t.createdAt),
		index("feature_revisions_author").on(t.authorId),
		index("feature_revisions_layer").on(t.layerId),
		index("feature_revisions_owner").on(t.ownerId),
		index("feature_revisions_page").on(t.pageId),
	],
);

/**
 * Minecraft players that features are attributed to. Not tied to the site's accounts: anyone
 * who can edit a feature can attribute it to anyone. Always a real account, found by its UUID.
 */
export const players = sqliteTable(
	"players",
	{
		id: id(),
		/** Dashed lowercase UUID. */
		uuid: text("uuid").notNull().unique(),
		/** The name as of the last check with Mojang. */
		name: text("name").notNull(),
		/** What people call them, in QuickText colours (see shared/src/quicktext.ts); null for none. */
		nickname: text("nickname"),
		/** The 8x8 face with the hat layer, as a PNG; null until the skin has been fetched. */
		head: blob("head", { mode: "buffer" }),
		/** The whole skin PNG, for drawing the body; null until it has been fetched. */
		skin: blob("skin", { mode: "buffer" }),
		/** Whether the skin has the slim (3 pixel) arms. */
		slim: integer("slim", { mode: "boolean" }).notNull().default(false),
		/** The skin's texture URL the head was made from, to skip unchanged skins. */
		skinUrl: text("skin_url"),
		/** When the name and skin were last checked with Mojang; 0 = never (added by an import). */
		checkedAt: integer("checked_at").notNull().default(0),
		/** The wiki page about the player, and the section of it (a heading's anchor). */
		pageId: integer("page_id").references(() => pages.id),
		pageSection: text("page_section"),
		createdBy: text("created_by").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: createdAt(),
	},
	(t) => [
		index("players_name").on(t.name),
		index("players_checked").on(t.checkedAt),
	],
);

/**
 * Who the live features are attributed to now; kept in step with the features' latest revisions
 * by insertRevision, so a player's features can be found without reading every revision.
 */
export const featurePlayers = sqliteTable(
	"feature_players",
	{
		featureId: integer("feature_id")
			.notNull()
			.references(() => features.id, { onDelete: "cascade" }),
		playerId: integer("player_id")
			.notNull()
			.references(() => players.id, { onDelete: "cascade" }),
		role: text("role", { enum: ["owner", "builder"] }).notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.featureId, t.playerId, t.role] }),
		index("feature_players_player").on(t.playerId),
	],
);

/** The identity of a wiki page; what it says is in page_revisions. */
export const pages = sqliteTable("pages", {
	id: id(),
	createdAt: createdAt(),
});

/** Append-only, like feature_revisions. Everything below it in this section is derived from it. */
export const pageRevisions = sqliteTable(
	"page_revisions",
	{
		id: id(),
		pageId: integer("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		authorId: text("author_id")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
		deleted: bool("deleted").notNull().default(false),
		title: text("title").notNull(),
		/** Markdown, with an optional front matter block of properties. */
		body: text("body").notNull(),
		comment: text("comment").notNull().default(""),
		/** Where an imported revision came from (e.g. `miraheze:wiki.example.org`); null for edits made here. */
		importSource: text("import_source"),
	},
	(t) => [
		index("page_revisions_import").on(t.importSource),
		index("page_revisions_page").on(t.pageId, t.createdAt),
		index("page_revisions_author").on(t.authorId),
	],
);

/**
 * The latest revision of each page, with what is read from its body. Rewritten by
 * insertPageRevision; rebuildPageIndex makes it again from page_revisions alone.
 */
export const pageCurrent = sqliteTable(
	"page_current",
	{
		pageId: integer("page_id")
			.primaryKey()
			.references(() => pages.id, { onDelete: "cascade" }),
		revisionId: integer("revision_id").notNull(),
		title: text("title").notNull(),
		slug: text("slug").notNull(),
		/** slugKey(slug): slugs with the same key are the same page. */
		slugKey: text("slug_key").notNull(),
		/** Markdown source of the first paragraph. */
		summary: text("summary").notNull(),
		properties: text("properties", { mode: "json" })
			.$type<Record<string, string>>()
			.notNull(),
		/** The author of the latest revision. */
		authorId: text("author_id")
			.notNull()
			.references(() => users.id),
		/** The author of the first revision. */
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		updatedAt: integer("updated_at").notNull(),
		deleted: bool("deleted").notNull().default(false),
	},
	(t) => [
		// A slug belongs to one live page; deleted pages let go of theirs.
		uniqueIndex("page_current_live_slug")
			.on(t.slugKey)
			.where(sql`${t.deleted} = 0`),
		index("page_current_slug").on(t.slugKey),
		index("page_current_updated").on(t.updatedAt),
	],
);

/** Where the live pages link to (pages, by slug key; they need not exist). */
export const pageLinks = sqliteTable(
	"page_links",
	{
		fromPageId: integer("from_page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		toSlugKey: text("to_slug_key").notNull(),
		/** The slug as written in the link, for naming a page that does not exist yet. */
		toSlug: text("to_slug").notNull(),
		toSection: text("to_section"),
	},
	(t) => [
		index("page_links_to").on(t.toSlugKey),
		index("page_links_from").on(t.fromPageId),
	],
);

/** One row per value of each property of a live page; a list property (`a, b`) has a row for each item. */
export const pageProperties = sqliteTable(
	"page_properties",
	{
		pageId: integer("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		value: text("value").notNull(),
		/** The value in lowercase, for comparing. */
		valueKey: text("value_key").notNull(),
	},
	(t) => [
		index("page_properties_value").on(t.key, t.valueKey),
		index("page_properties_page").on(t.pageId),
	],
);

/** Old slugs of pages that were renamed. */
export const pageRedirects = sqliteTable(
	"page_redirects",
	{
		slugKey: text("slug_key").primaryKey(),
		slug: text("slug").notNull(),
		pageId: integer("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
	},
	(t) => [index("page_redirects_page").on(t.pageId)],
);

export const invites = sqliteTable("invites", {
	id: id(),
	tokenHash: text("token_hash").notNull().unique(),
	/** null: a map invite (makes a moderator). */
	layerId: integer("layer_id").references(() => layers.id, {
		onDelete: "cascade",
	}),
	role: text("role", { enum: options(inviteRoleSchema) }).notNull(),
	createdBy: text("created_by")
		.notNull()
		.references(() => users.id),
	expiresAt: integer("expires_at"),
	maxUses: integer("max_uses"),
	uses: integer("uses").notNull().default(0),
	revoked: bool("revoked").notNull().default(false),
});

/**
 * Folders of the file library (/files). Names are unique within a folder, ignoring case, across
 * folders and files alike; the server checks that, since a null parent can't be in a unique index.
 */
export const fileFolders = sqliteTable(
	"file_folders",
	{
		id: id(),
		/** null: at the top of the library. */
		parentId: integer("parent_id").references(
			(): AnySQLiteColumn => fileFolders.id,
			{ onDelete: "cascade" },
		),
		name: text("name").notNull(),
		description: text("description").notNull().default(""),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
	},
	(t) => [index("file_folders_parent").on(t.parentId)],
);

/** Files of the library; the content is `<DATA_DIR>/files/<hash>`, shared by files with the same content. */
export const fileEntries = sqliteTable(
	"file_entries",
	{
		id: id(),
		/** null: at the top of the library. */
		folderId: integer("folder_id").references(() => fileFolders.id, {
			onDelete: "cascade",
		}),
		name: text("name").notNull(),
		/** sha256 of the content. */
		hash: text("hash").notNull(),
		bytes: integer("bytes").notNull(),
		uploadedBy: text("uploaded_by")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
		/** When the content was last replaced; createdAt until then. */
		updatedAt: integer("updated_at").notNull(),
		downloads: integer("downloads").notNull().default(0),
	},
	(t) => [
		index("file_entries_folder").on(t.folderId),
		index("file_entries_hash").on(t.hash),
	],
);

/** Who may add, change and delete files in a folder and everything below it, besides moderators. */
export const fileGrants = sqliteTable(
	"file_grants",
	{
		folderId: integer("folder_id")
			.notNull()
			.references(() => fileFolders.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		createdAt: createdAt(),
	},
	(t) => [
		primaryKey({ columns: [t.folderId, t.userId] }),
		index("file_grants_user").on(t.userId),
	],
);

/** Short links to a view of the map: /s/<code> redirects to /?<query>. */
export const shortLinks = sqliteTable("short_links", {
	code: text("code").primaryKey(),
	/** The view's query string, without the "?"; one link per view. A pinned moment is `seq=` (see revisions.seq), not `rev=`. */
	query: text("query").notNull().unique(),
	/** null: made by an anonymous visitor. */
	createdBy: text("created_by").references(() => users.id),
	createdAt: createdAt(),
});

export const jobs = sqliteTable("jobs", {
	id: id(),
	type: text("type", {
		enum: [
			"process_upload",
			"erase_upload",
			"rebuild_history",
			"gc_blobs",
			"delete_dimension",
		],
	}).notNull(),
	payload: text("payload", { mode: "json" }).notNull(),
	status: text("status", { enum: ["pending", "processing", "done", "failed"] })
		.notNull()
		.default("pending"),
	attempts: integer("attempts").notNull().default(0),
	/** Why a job that has no revision to carry it (a history rebuild) failed. */
	error: text("error"),
	createdAt: createdAt(),
	completedAt: integer("completed_at"),
});

/** The size of every stored tile image, recorded when it is written, so storage is summed rather than measured. */
export const blobFiles = sqliteTable("blobs", {
	hash: text("hash").primaryKey(),
	bytes: integer("bytes").notNull(),
	createdAt: createdAt(),
});

/** Append-only: a row after each upload, upload deletion, blob cleanup and server start. */
export const storageHistory = sqliteTable("storage_history", {
	id: id(),
	at: integer("at").notNull(),
	reason: text("reason", {
		enum: ["upload", "erase", "gc", "boot", "rebuild"],
	}).notNull(),
	blobCount: integer("blob_count").notNull(),
	blobBytes: integer("blob_bytes").notNull(),
	/** The part of the above that the map's history still uses; the rest awaits the cleanup (Manage → Statistics). */
	referencedBlobs: integer("referenced_blobs").notNull(),
	referencedBytes: integer("referenced_bytes").notNull(),
	dbBytes: integer("db_bytes").notNull(),
});

/**
 * Counters of what the server sent. `hour` is the start of the period a row covers: a minute for
 * the last day, an hour for the last 90 days, and a day before that.
 */
export const trafficHourly = sqliteTable(
	"traffic_hourly",
	{
		hour: integer("hour").notNull(),
		category: text("category", {
			enum: ["tiles", "blobs", "preview", "api", "auth", "static", "files"],
		}).notNull(),
		/** Only for tiles and blobs; "" otherwise. */
		domain: text("domain").notNull().default(""),
		requests: integer("requests").notNull().default(0),
		bytes: integer("bytes").notNull().default(0),
		s2xx: integer("s2xx").notNull().default(0),
		s3xx: integer("s3xx").notNull().default(0),
		s4xx: integer("s4xx").notNull().default(0),
		s5xx: integer("s5xx").notNull().default(0),
	},
	(t) => [primaryKey({ columns: [t.hour, t.category, t.domain] })],
);
