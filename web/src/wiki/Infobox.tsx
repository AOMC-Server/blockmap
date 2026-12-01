import { parseBody, type Section } from "@blockmap/shared/wiki";
import type {
	WikiLinked,
	WikiLinkedFeature,
	WikiLinkedLayer,
	WikiLinkedPlayer,
	WikiPage,
} from "@blockmap/shared/wikiApi";
import { type ComponentChildren, Fragment } from "preact";
import { useState } from "preact/hooks";
import { api, attempt, showNotice } from "../api";
import { featureTitle, pointsOf, TYPE_LABEL } from "../featureInfo";
import { setLayerPage, updateFeature } from "../layers";
import { featureMapUrl, playerPageUrl } from "../players";
import { currentMap } from "../state";
import { PlayerHead, PlayerLink } from "../ui/PlayerHead";
import { AppLink } from "./AppLink";
import type { MarkupContext } from "./context";
import { wikiWritable } from "./data";
import { LayerLink } from "./dataDirectives";
import { openLinkDialog } from "./dialogs";
import type { Layer, OnMap } from "./linked";
import { libraryImageSrc } from "./links";
import { reloadWiki } from "./live";
import { MarkupInline } from "./Markup";
import { isModifiedClick } from "./navigation";
import { centreOf, groupBySection } from "./onMap";
import { goto, scrollToHash, wikiLocation } from "./router";

/**
 * `image`: the picture of the page, when it is a picture of the file library. It may be written
 * as an image (`![alt](/files/…)`) or as the path itself.
 */
function pictureOf(
	value: string | undefined,
): { src: string; alt: string } | null {
	if (!value) return null;
	const img = parseBody(value)
		.tree.children.flatMap((n) => (n.type === "paragraph" ? n.children : []))
		.find((n) => n.type === "image");
	const url = img?.type === "image" ? img.url : value.trim();
	const src = libraryImageSrc(url, location.origin);
	if (src === null) return null;
	return { src, alt: img?.type === "image" ? (img.alt ?? "") : "" };
}

const dimensionName = (slug: string) =>
	currentMap.value?.dimensions.find((d) => d.slug === slug)?.name ?? slug;

/**
 * A page's infobox: its picture, its properties as a table, and what on the map links to it. It
 * floats beside the text on a wide column; in the side panel (`compact`) it is full width, with
 * the map line leading it. Editors can take a link off, and link the page from here.
 */
export function Infobox(props: {
	/** The live page. Null for an old revision or the editor's preview, which have no map data. */
	page: WikiPage | null;
	properties: Record<string, string>;
	sections: readonly Section[];
	onMap: OnMap | null;
	compact: boolean;
	/** Leads the box in the side panel: how many features the page has on the map, and fitting them. */
	mapLine?: ComponentChildren;
	context: MarkupContext;
}) {
	const { page, properties, sections, onMap, compact, mapLine, context } =
		props;
	const picture = pictureOf(properties.image);
	const rows = Object.entries(properties).filter(
		([key]) => key !== "image" && key !== "tags",
	);
	const linkable = page !== null && !page.deleted && wikiWritable.value;
	const linked = onMap?.linked.data ?? null;
	const showLinked =
		page !== null &&
		onMap !== null &&
		linked !== null &&
		(countOf(linked) > 0 || linkable);
	if (!picture && rows.length === 0 && !showLinked && !mapLine) return null;

	return (
		<aside
			class={compact ? "wiki-infobox compact" : "wiki-infobox"}
			aria-label="About this page"
		>
			{picture && (
				<figure class="wiki-infobox-picture">
					<img
						class="wiki-image"
						src={picture.src}
						alt={picture.alt}
						loading="lazy"
					/>
				</figure>
			)}
			{mapLine}
			{rows.length > 0 && (
				<dl class="wiki-props">
					{rows.map(([key, value]) => (
						<Fragment key={key}>
							<dt>{key}</dt>
							<dd>
								<MarkupInline markdown={value} context={context} />
							</dd>
						</Fragment>
					))}
				</dl>
			)}
			{showLinked && page && onMap && linked && (
				<OnMapList
					page={page}
					onMap={onMap}
					linked={linked}
					sections={sections}
					compact={compact}
					linkable={linkable}
					context={context}
				/>
			)}
		</aside>
	);
}

const countOf = (l: WikiLinked) =>
	l.features.length + l.layers.length + l.players.length;

/** Linked rows shown before "Show all", on a narrow screen (see wiki.css). */
const ROWS_BEFORE_MORE = 3;

/** What on the map links to the page, grouped by the section it names (headings by title, from two groups on). */
function OnMapList(props: {
	page: WikiPage;
	onMap: OnMap;
	linked: WikiLinked;
	sections: readonly Section[];
	compact: boolean;
	linkable: boolean;
	context: MarkupContext;
}) {
	const { page, onMap, linked, sections, compact, linkable, context } = props;
	const [expanded, setExpanded] = useState(false);
	const groups = groupBySection(
		[...linked.features, ...linked.layers, ...linked.players],
		sections.map((s) => s.anchor),
	);
	const titled = groups.length > 1;
	const titleOf = (section: string | null) =>
		sections.find((s) => s.anchor === section)?.title || section || "";
	const view = onMap.view;
	// The order the rows are drawn in: on a narrow screen the ones after the first few wait for "Show all".
	const order = groups.flatMap((group) => [
		...linked.features
			.filter((f) => f.section === group.section)
			.map((f) => `f${f.id}`),
		...linked.layers
			.filter((l) => l.section === group.section)
			.map((l) => `l${l.id}`),
		...linked.players
			.filter((p) => p.section === group.section)
			.map((p) => `p${p.id}`),
	]);
	const collapsed = (key: string) => order.indexOf(key) >= ROWS_BEFORE_MORE;
	const dimensions = new Set(linked.features.map((f) => f.dimension));
	const total = countOf(linked);

	return (
		<section
			class={expanded ? "wiki-linked-section expanded" : "wiki-linked-section"}
			aria-label="On the map"
		>
			{!compact && <h2 class="wiki-infobox-heading">On the map</h2>}
			{!compact && view?.imageUrl && (
				<AppLink
					href={onMap.mapHref}
					context={context}
					class="wiki-infobox-map"
					title={`Open the map at ${page.title}`}
				>
					<img
						class="wiki-map-image"
						src={view.imageUrl}
						alt={`Map of the features on ${page.title}`}
						loading="lazy"
					/>
				</AppLink>
			)}
			{groups.map((group) => {
				const section = group.section;
				return (
					<div class="wiki-linked-group" key={section ?? ""}>
						{titled && (
							<GroupTitle
								section={section}
								title={titleOf(section)}
								compact={compact}
							/>
						)}
						<ul class="wiki-linked">
							{linked.features
								.filter((f) => f.section === section)
								.map((f) => (
									<FeatureRow
										key={`f${f.id}`}
										feature={f}
										layer={onMap.layerOf.get(f.id)}
										showDimension={dimensions.size > 1}
										collapsed={collapsed(`f${f.id}`)}
										linkable={linkable}
										context={context}
									/>
								))}
							{linked.layers
								.filter((l) => l.section === section)
								.map((l) => (
									<LayerRow
										key={`l${l.id}`}
										layer={l}
										collapsed={collapsed(`l${l.id}`)}
										linkable={linkable}
										context={context}
									/>
								))}
							{linked.players
								.filter((p) => p.section === section)
								.map((p) => (
									<PlayerRow
										key={`p${p.id}`}
										player={p}
										collapsed={collapsed(`p${p.id}`)}
										linkable={linkable}
									/>
								))}
						</ul>
					</div>
				);
			})}
			{linkable && total === 0 && (
				<p class="wiki-linked-empty">
					Not on the map yet. Link a feature, layer or player.
				</p>
			)}
			{total > ROWS_BEFORE_MORE && (
				<button
					type="button"
					class="btn small wide wiki-linked-more"
					aria-expanded={expanded}
					onClick={() => setExpanded((open) => !open)}
				>
					{expanded ? "Show fewer" : `Show all ${total}`}
				</button>
			)}
			{linkable && (
				<button
					type="button"
					class="btn small wide wiki-link-action"
					onClick={() => openLinkDialog(page)}
				>
					Link to the map…
				</button>
			)}
		</section>
	);
}

function GroupTitle(props: {
	section: string | null;
	title: string;
	compact: boolean;
}) {
	if (props.section === null)
		return <p class="wiki-linked-group-title">Whole page</p>;
	const { section } = props;
	return (
		<p class="wiki-linked-group-title">
			<a
				href={`#${encodeURIComponent(section)}`}
				onClick={(e) => jumpTo(e, section, props.compact)}
			>
				§ {props.title}
			</a>
		</p>
	);
}

/** Moves to a heading of this page: in the side panel within it, on the wiki page by address. */
function jumpTo(e: MouseEvent, section: string, inPanel: boolean) {
	if (isModifiedClick(e)) return;
	e.preventDefault();
	if (inPanel) {
		document.getElementById(section)?.scrollIntoView({ block: "start" });
		return;
	}
	const hash = `#${encodeURIComponent(section)}`;
	const { pathname, search } = wikiLocation.value;
	goto(`${pathname}${search}${hash}`);
	scrollToHash(hash);
}

function UnlinkButton(props: { label: string; onClick: () => void }) {
	return (
		<button
			type="button"
			class="btn small close wiki-unlink"
			title="Remove the link to this page"
			aria-label={`Remove the link to this page from ${props.label}`}
			onClick={props.onClick}
		>
			×
		</button>
	);
}

/** A linked feature: its type and name, then where it is and the heads of its owner and builders. */
function FeatureRow(props: {
	feature: WikiLinkedFeature;
	layer: Layer | undefined;
	showDimension: boolean;
	collapsed: boolean;
	linkable: boolean;
	context: MarkupContext;
}) {
	const {
		feature: f,
		layer,
		showDimension,
		collapsed,
		linkable,
		context,
	} = props;
	const title = featureTitle(f);
	const centre = centreOf(pointsOf(f));
	const where: string[] = [
		...(showDimension ? [dimensionName(f.dimension)] : []),
		...(centre ? [`${centre[0]}, ${centre[1]}`] : []),
		...(layer ? [layer.name] : []),
	];
	return (
		<li
			class={
				collapsed ? "wiki-linked-row wiki-linked-collapsed" : "wiki-linked-row"
			}
		>
			<div class="wiki-linked-line">
				<span class="wiki-linked-type">{TYPE_LABEL[f.type]}</span>
				<AppLink
					href={featureMapUrl({
						id: f.id,
						dimension: f.dimension,
						center: centre ?? [0, 0],
					})}
					context={context}
					class="wiki-linked-link"
				>
					{title}
				</AppLink>
				{linkable && (
					<UnlinkButton label={title} onClick={() => void unlinkFeature(f)} />
				)}
			</div>
			{(where.length > 0 || f.owner || f.builders.length > 0) && (
				<div class="wiki-linked-meta">
					{where.length > 0 && <span>{where.join(" · ")}</span>}
					{(f.owner || f.builders.length > 0) && (
						<span class="wiki-linked-heads">
							{f.owner && (
								<Head player={f.owner} title={`Owner: ${f.owner.name}`} />
							)}
							{f.builders.map((b) => (
								<Head key={b.id} player={b} title={`Builder: ${b.name}`} />
							))}
						</span>
					)}
				</div>
			)}
		</li>
	);
}

/** A player's face, linked to their page: the title says what they are for the feature. */
function Head(props: { player: { id: number; name: string }; title: string }) {
	return (
		<a href={playerPageUrl(props.player)} class="wiki-linked-head">
			<PlayerHead player={props.player} size={16} title={props.title} />
		</a>
	);
}

function LayerRow(props: {
	layer: WikiLinkedLayer;
	collapsed: boolean;
	linkable: boolean;
	context: MarkupContext;
}) {
	const { layer, collapsed, linkable, context } = props;
	return (
		<li
			class={
				collapsed ? "wiki-linked-row wiki-linked-collapsed" : "wiki-linked-row"
			}
		>
			<div class="wiki-linked-line">
				<span class="wiki-linked-type">Layer</span>
				<LayerLink
					layer={layer}
					dimension={layer.dimension}
					context={context}
				/>
				{linkable && (
					<UnlinkButton
						label={`the layer ${layer.name}`}
						onClick={() => void unlinkLayer(layer)}
					/>
				)}
			</div>
			<div class="wiki-linked-meta">
				<span>
					{dimensionName(layer.dimension)}
					{layer.visibility === "private" && " · private"}
				</span>
			</div>
		</li>
	);
}

function PlayerRow(props: {
	player: WikiLinkedPlayer;
	collapsed: boolean;
	linkable: boolean;
}) {
	const { player, collapsed, linkable } = props;
	return (
		<li
			class={
				collapsed ? "wiki-linked-row wiki-linked-collapsed" : "wiki-linked-row"
			}
		>
			<div class="wiki-linked-line">
				<span class="wiki-linked-type">Player</span>
				<PlayerLink player={player} />
				{linkable && (
					<UnlinkButton
						label={player.name}
						onClick={() => void unlinkPlayer(player)}
					/>
				)}
			</div>
		</li>
	);
}

/** Takes the page link off a feature. A feature has no popup text while it is linked, so it shows none after. */
async function unlinkFeature(f: WikiLinkedFeature) {
	if (!confirm(`Remove the link to this page from “${featureTitle(f)}”?`))
		return;
	const res = await updateFeature(f.id, { page: null }, f.revisionId);
	if (res.saved) reloadWiki();
	else if (res.conflict)
		showNotice(
			"The feature changed meanwhile. Look at it again, then try again.",
			"error",
		);
	else if (res.pageIssue) showNotice(res.pageIssue, "error");
}

async function unlinkLayer(layer: WikiLinkedLayer) {
	if (!confirm(`Remove the link to this page from the layer “${layer.name}”?`))
		return;
	const res = await setLayerPage(layer.id, null);
	if (res.saved) reloadWiki();
	else if (res.pageIssue) showNotice(res.pageIssue, "error");
}

async function unlinkPlayer(player: WikiLinkedPlayer) {
	if (!confirm(`Remove the link to this page from ${player.name}?`)) return;
	const res = await attempt(() =>
		api.api.players[":id"].$patch({
			param: { id: String(player.id) },
			json: { page: null },
		}),
	);
	if (res.ok) reloadWiki();
	else showNotice(res.error, "error");
}
