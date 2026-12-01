import { Badge, ErrorBox } from "@aomc-server/block-ui";
import { useAsync } from "@aomc-server/block-ui/hooks";
import type { Section } from "@blockmap/shared/wiki";
import type {
	FeaturesDirectiveData,
	WikiLinked,
	WikiLinkedFeature,
	WikiLinkedLayer,
	WikiLinkedPlayer,
} from "@blockmap/shared/wikiApi";
import { useEffect } from "preact/hooks";
import { api, attempt } from "../api";
import { subscribe } from "../events";
import { featureTitle, pointsOf, TYPE_LABEL } from "../featureInfo";
import { featureMapUrl } from "../players";
import { currentMap } from "../state";
import { PlayerLink } from "../ui/PlayerHead";
import { AppLink } from "./AppLink";
import type { MarkupContext } from "./context";
import {
	LayerLink,
	MapPicture,
	PlayerList,
	useDirectiveData,
	useDirectiveLoader,
} from "./dataDirectives";
import { pageFilter } from "./directiveRequests";
import { wikiTick } from "./live";
import { isModifiedClick } from "./navigation";
import { centreOf, groupBySection } from "./onMap";
import { goto, scrollToHash, wikiLocation } from "./router";

const dimensionName = (slug: string) =>
	currentMap.value?.dimensions.find((d) => d.slug === slug)?.name ?? slug;

/** What links to the page, reloaded when the wiki changes and when a dimension's layers do. */
function useLinked(slug: string) {
	const state = useAsync<WikiLinked>(
		async (signal) => {
			const res = await attempt(() =>
				api.api.wiki.pages[":slug"].linked.$get(
					{ param: { slug } },
					{ init: { signal } },
				),
			);
			if (!res.ok) throw new Error(res.error);
			return res.body;
		},
		[slug],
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

/** Moves to a section of this page without a page load: the address changes and the page scrolls to it. */
function jumpTo(e: MouseEvent, hash: string) {
	if (isModifiedClick(e)) return;
	e.preventDefault();
	const { pathname, search } = wikiLocation.value;
	goto(`${pathname}${search}${hash}`);
	scrollToHash(hash);
}

type Layer = { id: number; name: string; color: string };

function FeatureItem(props: {
	feature: WikiLinkedFeature;
	layer: Layer | undefined;
	context: MarkupContext;
}) {
	const { feature: f, layer, context } = props;
	const centre = centreOf(pointsOf(f));
	return (
		<li class="wiki-on-map-item">
			<span class="wiki-on-map-type">{TYPE_LABEL[f.type]}</span>{" "}
			<AppLink
				href={featureMapUrl({
					id: f.id,
					dimension: f.dimension,
					center: centre ?? [0, 0],
				})}
				context={context}
				class="wiki-on-map-name"
			>
				{featureTitle(f)}
			</AppLink>
			{centre && (
				<span class="wiki-on-map-where">
					{dimensionName(f.dimension)}, {centre[0]}, {centre[1]}
				</span>
			)}
			{f.owner && (
				<span class="wiki-on-map-meta">
					Owner <PlayerLink player={f.owner} />
				</span>
			)}
			{f.builders.length > 0 && (
				<span class="wiki-on-map-meta">
					Builders <PlayerList players={f.builders} />
				</span>
			)}
			{layer && (
				<span class="wiki-on-map-meta">
					Layer{" "}
					<LayerLink layer={layer} dimension={f.dimension} context={context} />
				</span>
			)}
		</li>
	);
}

function LayerItem(props: { layer: WikiLinkedLayer; context: MarkupContext }) {
	const { layer, context } = props;
	return (
		<li class="wiki-on-map-item">
			<LayerLink layer={layer} dimension={layer.dimension} context={context} />
			{layer.visibility === "private" && (
				<>
					{" "}
					<Badge>private</Badge>
				</>
			)}
		</li>
	);
}

function SectionGroup(props: {
	section: string | null;
	title: string;
	features: WikiLinkedFeature[];
	layers: WikiLinkedLayer[];
	players: WikiLinkedPlayer[];
	layerOf: ReadonlyMap<number, Layer>;
	context: MarkupContext;
}) {
	const { section, features, layers, players, context } = props;
	const hash = section === null ? "" : `#${encodeURIComponent(section)}`;
	return (
		<div class="wiki-on-map-group">
			<p class="wiki-on-map-heading">
				{section === null ? (
					"Whole page"
				) : (
					<a href={hash} onClick={(e) => jumpTo(e, hash)}>
						{props.title}
					</a>
				)}
			</p>
			{features.length > 0 && (
				<ul class="wiki-on-map-list">
					{features.map((f) => (
						<FeatureItem
							key={`f${f.id}`}
							feature={f}
							layer={props.layerOf.get(f.id)}
							context={context}
						/>
					))}
				</ul>
			)}
			{layers.length > 0 && (
				<ul class="wiki-on-map-list">
					{layers.map((l) => (
						<LayerItem key={`l${l.id}`} layer={l} context={context} />
					))}
				</ul>
			)}
			{players.length > 0 && (
				<ul class="wiki-on-map-list">
					{players.map((p) => (
						<li key={`p${p.id}`} class="wiki-on-map-item">
							<PlayerLink player={p} />
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

/**
 * The "On the map" box of a page (W7.1): the features, layers and players that link to it, as the
 * viewer may see them, grouped by section, with a picture of the features. Hidden when nothing links.
 */
export function WikiLinkedBox(props: {
	slug: string;
	sections?: readonly Section[];
}) {
	const { slug } = props;
	const sections = props.sections ?? [];
	const linked = useLinked(slug);
	const loader = useDirectiveLoader();
	const data = linked.data;
	const filter = pageFilter(slug);
	const features = data?.features ?? [];
	const dimensions = new Set(features.map((f) => f.dimension));
	const sameDimension = dimensions.size === 1 ? [...dimensions][0] : undefined;
	// The layers a feature is listed under are not in the linked data: the features directive has them.
	const named = useDirectiveData<FeaturesDirectiveData>(
		"features",
		{ filter: filter ?? "", columns: "layer" },
		loader,
		filter !== null && features.length > 0,
	);
	const layerOf = new Map<number, Layer>(
		(named.data?.rows ?? []).map((row) => [row.id, row.layer]),
	);
	const context: MarkupContext = { loadDirective: loader };

	if (!data) {
		return linked.error ? (
			<aside class="wiki-on-map" aria-label="On the map">
				<p class="wiki-on-map-title">On the map</p>
				<ErrorBox message={linked.error} onRetry={linked.reload} />
			</aside>
		) : null;
	}
	const order = groupBySection(
		[...data.features, ...data.layers, ...data.players],
		sections.map((s) => s.anchor),
	).map((group) => group.section);
	if (order.length === 0) return null;
	const titleOf = (section: string | null) =>
		sections.find((s) => s.anchor === section)?.title ?? section ?? "";

	return (
		<aside class="wiki-on-map" aria-label="On the map">
			<p class="wiki-on-map-title">On the map</p>
			{features.length > 0 && filter !== null && (
				<div class="wiki-on-map-picture">
					<MapPicture
						attributes={{
							filter,
							...(sameDimension ? { dimension: sameDimension } : {}),
						}}
						alt="Map of the features that link to this page"
						context={context}
					/>
				</div>
			)}
			{order.map((section) => (
				<SectionGroup
					key={section ?? ""}
					section={section}
					title={titleOf(section)}
					features={data.features.filter((f) => f.section === section)}
					layers={data.layers.filter((l) => l.section === section)}
					players={data.players.filter((p) => p.section === section)}
					layerOf={layerOf}
					context={context}
				/>
			))}
		</aside>
	);
}
