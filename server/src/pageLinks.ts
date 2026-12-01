import type { Role } from "@blockmap/shared";
import type {
	WikiLinked,
	WikiLinkedFeature,
	WikiLinkedLayer,
	WikiLinkedPlayer,
} from "@blockmap/shared/wikiApi";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./db/client";
import {
	dimensions,
	featureRevisions,
	features,
	layerMembers,
	layers,
	pageCurrent,
	players,
} from "./db/schema";
import { viewsOf } from "./features";
import { pageLinksOf } from "./pages";
import { type Actor, canViewLayer, effectiveLayerRole } from "./permissions";

/** Who is looking: their login (null when anonymous) and their role. */
export type Viewer = { user: Actor; role: Role };

export type LinkedFeature = WikiLinkedFeature;
export type LinkedLayer = WikiLinkedLayer;
export type LinkedPlayer = WikiLinkedPlayer;
export type LinkedSubjects = WikiLinked;

/**
 * What links to a wiki page, as the viewer may see it: the features, layers and players whose link
 * names the page, each with the section it names. A feature is listed when it is current and not
 * deleted, its home layer is live, and the viewer may see one of the layers it is in (so a feature
 * in a private layer stays hidden unless the viewer may see that layer). A layer is listed when
 * the viewer may see it. Players are public. A deleted page has no links.
 */
export function linkedSubjects(
	db: Db,
	viewer: Viewer,
	pageId: number,
): LinkedSubjects {
	const live = db
		.select({ id: pageCurrent.pageId })
		.from(pageCurrent)
		.where(and(eq(pageCurrent.pageId, pageId), eq(pageCurrent.deleted, false)))
		.get();
	if (!live) return { features: [], layers: [], players: [] };

	// A feature links to the page when its latest revision does and it is not deleted.
	const featureRows = db
		.select({ feature: features, revision: featureRevisions })
		.from(featureRevisions)
		.innerJoin(features, eq(features.id, featureRevisions.featureId))
		.where(
			and(
				eq(featureRevisions.pageId, pageId),
				eq(featureRevisions.deleted, false),
				sql`${featureRevisions.id} = (SELECT max(x.id) FROM feature_revisions x WHERE x.feature_id = ${featureRevisions.featureId})`,
			),
		)
		.orderBy(features.id)
		.all();
	const linkedLayers = db
		.select({ layer: layers, dimension: dimensions.slug })
		.from(layers)
		.innerJoin(dimensions, eq(dimensions.id, layers.dimensionId))
		.where(and(eq(layers.pageId, pageId), isNull(layers.deletedAt)))
		.orderBy(layers.name)
		.all();
	const linkedPlayers = db
		.select({
			id: players.id,
			uuid: players.uuid,
			name: players.name,
			pageId: players.pageId,
			pageSection: players.pageSection,
		})
		.from(players)
		.where(eq(players.pageId, pageId))
		.orderBy(players.name)
		.all();

	// The live layers the features are in and the viewer's role on each.
	const layerIds = [
		...new Set([
			...featureRows.flatMap(({ revision }) => [
				revision.layerId,
				...revision.alsoIn,
			]),
			...linkedLayers.map(({ layer }) => layer.id),
		]),
	];
	const known = new Map(
		layerIds.length === 0
			? []
			: db
					.select({ layer: layers, dimension: dimensions.slug })
					.from(layers)
					.innerJoin(dimensions, eq(dimensions.id, layers.dimensionId))
					.where(and(inArray(layers.id, layerIds), isNull(layers.deletedAt)))
					.all()
					.map((r) => [r.layer.id, r]),
	);
	const memberships = new Map<
		number,
		(typeof layerMembers.$inferSelect)["role"]
	>();
	if (viewer.user && layerIds.length > 0)
		for (const m of db
			.select({ layerId: layerMembers.layerId, role: layerMembers.role })
			.from(layerMembers)
			.where(
				and(
					eq(layerMembers.userId, viewer.user.id),
					inArray(layerMembers.layerId, layerIds),
				),
			)
			.all())
			memberships.set(m.layerId, m.role);
	const seeable = (layer: typeof layers.$inferSelect) =>
		canViewLayer(
			viewer.role,
			layer,
			effectiveLayerRole(viewer.user, layer, memberships.get(layer.id) ?? null),
		);

	const shown = featureRows.filter(
		({ revision }) =>
			known.has(revision.layerId) &&
			[revision.layerId, ...revision.alsoIn].some((id) => {
				const row = known.get(id);
				return row !== undefined && seeable(row.layer);
			}),
	);
	const pageOf = pageLinksOf(db, [
		...linkedLayers.map(({ layer }) => layer),
		...linkedPlayers,
	]);

	return {
		features: viewsOf(db, shown).map((view) => ({
			...view,
			dimension: known.get(view.layerId)?.dimension ?? "",
			section: view.page?.section ?? null,
		})),
		layers: linkedLayers
			.filter(({ layer }) => seeable(layer))
			.map(({ layer, dimension }) => ({
				id: layer.id,
				dimension,
				name: layer.name,
				color: layer.color,
				visibility: layer.visibility,
				section: pageOf(layer)?.section ?? null,
			})),
		players: linkedPlayers.map((p) => ({
			id: p.id,
			uuid: p.uuid,
			name: p.name,
			section: pageOf(p)?.section ?? null,
		})),
	};
}

/**
 * The dimensions with a live feature or a live layer that links to a page (a deleted feature or
 * layer does not count). Their layers topics are announced when the page changes, as their
 * popups show the page's title and summary.
 */
export function dimensionsLinking(
	db: Pick<Db, "all">,
	pageId: number,
): number[] {
	return db
		.all<{ dimensionId: number }>(
			sql`SELECT layers.dimension_id AS dimensionId FROM layers
				WHERE layers.page_id = ${pageId} AND layers.deleted_at IS NULL
			UNION
			SELECT l.dimension_id AS dimensionId FROM feature_revisions r
				JOIN features f ON f.id = r.feature_id
				JOIN layers l ON l.id = f.layer_id
				WHERE r.page_id = ${pageId} AND r.deleted = 0 AND l.deleted_at IS NULL
				AND r.id = (SELECT max(x.id) FROM feature_revisions x WHERE x.feature_id = r.feature_id)`,
		)
		.map((r) => r.dimensionId);
}
