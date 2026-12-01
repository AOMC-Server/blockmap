import { useAsync, useDebounced } from "@aomc-server/block-ui/hooks";
import { DYE_HEX, type Dye } from "@blockmap/shared/colors";
import type { PageLinkView } from "@blockmap/shared/pageLinks";
import type { Player } from "@blockmap/shared/players";
import { pictureOptions } from "@blockmap/shared/wiki";
import type {
	CountDirectiveData,
	DirectiveColumn,
	DirectiveFeature,
	FeaturesDirectiveData,
	MapDirectiveData,
	PagesDirectiveData,
} from "@blockmap/shared/wikiApi";
import { type ComponentChildren, Fragment } from "preact";
import { useMemo } from "preact/hooks";
import { api } from "../api";
import { featureTitle } from "../featureInfo";
import { featureMapUrl } from "../players";
import { PlayerLink } from "../ui/PlayerHead";
import { AppLink } from "./AppLink";
import type { DirectiveContext, MarkupContext } from "./context";
import {
	createDirectiveCache,
	DIRECTIVE_DEBOUNCE_MS,
	DirectiveError,
	type DirectiveLoader,
	directiveFailure,
	directiveKey,
	filterMapUrl,
	layerMapUrl,
	mapAltText,
	parseColumns,
	parseDirectiveKey,
} from "./directiveRequests";
import { wikiTick } from "./live";
import { MarkupInline } from "./Markup";
import { pageHref } from "./route";

/** Asks the server for a directive's data. Not cached: `useDirectiveLoader` is the cached one. */
export async function fetchDirective(
	name: string,
	attributes: Record<string, string>,
	signal?: AbortSignal,
): Promise<unknown> {
	let res: Awaited<ReturnType<typeof api.api.wiki.directive.$post>>;
	try {
		res = await api.api.wiki.directive.$post(
			{ json: { name, attributes } },
			{ init: { signal } },
		);
	} catch (e) {
		if (signal?.aborted) throw e;
		throw new DirectiveError(e instanceof Error ? e.message : "Network error");
	}
	if (res.ok) return res.json();
	throw directiveFailure(res.status, await res.json().catch(() => null));
}

/**
 * The loader of one page view: identical requests share one answer, and a wiki change asks again,
 * as the page's other data does.
 */
export function useDirectiveLoader(): DirectiveLoader {
	const tick = wikiTick.value;
	return useMemo(() => createDirectiveCache(fetchDirective), [tick]);
}

/** Shown while a directive's data loads. */
function Waiting() {
	return (
		<p class="muted state" role="status">
			Loading…
		</p>
	);
}

const loaderOf = (context: MarkupContext | undefined): DirectiveLoader =>
	context?.loadDirective ?? fetchDirective;

type Answer = { data: unknown } | { error: DirectiveError };

type DirectiveState<T> = {
	data: T | null;
	error: DirectiveError | null;
	loading: boolean;
};

const toDirectiveError = (e: unknown): DirectiveError =>
	e instanceof DirectiveError
		? e
		: new DirectiveError(
				e instanceof Error ? e.message : "Something went wrong",
			);

/**
 * The data of a directive for its attributes as typed. It is asked for once the attributes have
 * stopped changing, so a preview doesn't ask on every key; a request that a newer one replaces is
 * aborted. The last answer stays until the next one arrives.
 */
export function useDirectiveData<T>(
	name: string,
	attributes: Record<string, string>,
	load: DirectiveLoader,
	enabled = true,
): DirectiveState<T> {
	const settled = useDebounced(
		directiveKey(name, attributes),
		DIRECTIVE_DEBOUNCE_MS,
	);
	const state = useAsync<Answer>(
		enabled
			? (signal) => {
					const request = parseDirectiveKey(settled);
					return load(request.name, request.attributes, signal).then(
						(data): Answer => ({ data }),
						(e: unknown): Answer => ({ error: toDirectiveError(e) }),
					);
				}
			: null,
		[settled, load, enabled],
	);
	const answer = state.data;
	return {
		data: answer && "data" in answer ? (answer.data as T) : null,
		error: answer && "error" in answer ? answer.error : null,
		loading: state.loading,
	};
}

/** Why a directive shows nothing: the reason and where in the attribute it is, for editors; a plain note for readers. */
function Failure(props: {
	error: DirectiveError;
	editor?: boolean;
	inline?: boolean;
}) {
	const { error } = props;
	const where = error.at === null ? "" : ` (at character ${error.at + 1})`;
	const Tag = props.inline ? "span" : "div";
	return (
		<Tag class="wiki-directive-error" role="alert">
			{props.editor
				? `${error.message}${where}`
				: "This can't be shown right now."}
		</Tag>
	);
}

/** Players, as links to their pages, separated by commas. */
export function PlayerList(props: { players: readonly Player[] }) {
	return props.players.map((player, i) => (
		<Fragment key={player.id}>
			{i > 0 && ", "}
			<PlayerLink player={player} />
		</Fragment>
	));
}

/** A layer's colour, as a small square. */
function Swatch(props: { color: string }) {
	const hex = (DYE_HEX as Record<string, string | undefined>)[
		props.color as Dye
	];
	return (
		<span
			class="wiki-swatch"
			style={{ background: hex ?? "transparent" }}
			aria-hidden="true"
		/>
	);
}

/** A layer, by its colour and name, linking to the map with only that layer shown. */
export function LayerLink(props: {
	layer: { id: number; name: string; color: string };
	dimension: string;
	context?: MarkupContext;
}) {
	return (
		<AppLink
			href={layerMapUrl(props.dimension, props.layer.id)}
			context={props.context}
			class="wiki-layer-link"
		>
			<Swatch color={props.layer.color} />
			{props.layer.name}
		</AppLink>
	);
}

/** The address of a page as a feature or a layer links to it: at its section, when it names one. */
const pageLinkHref = (page: PageLinkView) =>
	`${pageHref(page.slug)}${page.section ? `#${encodeURIComponent(page.section)}` : ""}`;

/** The heading of each column of a `features` directive. */
export const COLUMN_TITLES: Record<DirectiveColumn, string> = {
	name: "Name",
	owner: "Owner",
	builders: "Builders",
	coordinates: "Coordinates",
	layer: "Layer",
	page: "Page",
	summary: "Summary",
};

function FeatureCell(props: {
	column: DirectiveColumn;
	row: DirectiveFeature;
	context: DirectiveContext;
}) {
	const { column, row, context } = props;
	switch (column) {
		case "name":
			return (
				<AppLink
					href={featureMapUrl({
						id: row.id,
						dimension: row.dimension,
						center: row.coordinates,
					})}
					context={context}
				>
					{featureTitle(row)}
				</AppLink>
			);
		case "owner":
			return row.owner ? <PlayerLink player={row.owner} /> : null;
		case "builders":
			return <PlayerList players={row.builders} />;
		case "coordinates":
			return `${row.coordinates[0]}, ${row.coordinates[1]}`;
		case "layer":
			return (
				<LayerLink
					layer={row.layer}
					dimension={row.dimension}
					context={context}
				/>
			);
		case "page":
			return row.page ? (
				<AppLink href={pageLinkHref(row.page)} context={context}>
					{row.page.title}
					{row.page.deleted && " (deleted)"}
				</AppLink>
			) : null;
		case "summary":
			return <MarkupInline markdown={row.summary} context={context} />;
	}
}

/** `::features{filter columns sort dimension}`: a table of the features the filter matches. */
export function Features(props: {
	attributes: Record<string, string>;
	context: DirectiveContext;
}) {
	const { attributes, context } = props;
	const { data, error, loading } = useDirectiveData<FeaturesDirectiveData>(
		"features",
		attributes,
		loaderOf(context),
	);
	if (error) return <Failure error={error} editor={context.editorMode} />;
	if (!data) return loading ? <Waiting /> : null;
	const columns = parseColumns(attributes.columns);
	return (
		<div class="wiki-directive wiki-features">
			{data.rows.length > 0 ? (
				<div class="wiki-table-wrap">
					<table>
						<thead>
							<tr>
								{columns.map((c) => (
									<th key={c} scope="col">
										{COLUMN_TITLES[c]}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{data.rows.map((row) => (
								<tr key={row.id}>
									{columns.map((c) => (
										<td key={c}>
											<FeatureCell column={c} row={row} context={context} />
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<div class="wiki-directive-note">Nothing on the map matches.</div>
			)}
			{data.truncated && (
				<div class="wiki-directive-note">
					Showing {data.rows.length} of {data.total}.{" "}
					<AppLink
						href={filterMapUrl(attributes.filter, attributes.dimension)}
						context={context}
					>
						Show all on the map
					</AppLink>
				</div>
			)}
		</div>
	);
}

/** `::pages{filter sort limit}`: the pages the filter matches, with their summaries. */
export function Pages(props: {
	attributes: Record<string, string>;
	context: DirectiveContext;
}) {
	const { attributes, context } = props;
	const { data, error, loading } = useDirectiveData<PagesDirectiveData>(
		"pages",
		attributes,
		loaderOf(context),
	);
	if (error) return <Failure error={error} editor={context.editorMode} />;
	if (!data) return loading ? <Waiting /> : null;
	return (
		<div class="wiki-directive wiki-pages">
			{data.pages.length > 0 ? (
				<ul class="wiki-list">
					{data.pages.map((page) => (
						<li key={page.id}>
							<AppLink
								href={pageHref(page.slug)}
								context={context}
								class="wiki-list-title"
							>
								{page.title}
							</AppLink>
							{page.summary !== "" && (
								<div class="wiki-list-summary">
									<MarkupInline markdown={page.summary} context={context} />
								</div>
							)}
						</li>
					))}
				</ul>
			) : (
				<div class="wiki-directive-note">No pages match.</div>
			)}
			{data.truncated && (
				<div class="wiki-directive-note">
					Showing {data.pages.length} of {data.total}.
				</div>
			)}
		</div>
	);
}

/** What a map's own attributes say about showing it; the server is not asked about them. */
const LOOK_ATTRIBUTES = ["width", "align"];

/**
 * A picture of part of the map: framed on the features the attributes match, or on the area they
 * name. Clicking it opens the map there. `alt` says what the picture is for (default: the filter);
 * `width`, `align` and a caption make it a figure like a picture's.
 */
export function MapPicture(props: {
	attributes: Record<string, string>;
	alt?: string;
	caption?: ComponentChildren;
	context?: MarkupContext;
}) {
	const { attributes, context } = props;
	const query = useMemo(
		() =>
			Object.fromEntries(
				Object.entries(attributes).filter(
					([k]) => !LOOK_ATTRIBUTES.includes(k),
				),
			),
		[attributes],
	);
	const look = pictureOptions(
		LOOK_ATTRIBUTES.filter((k) => attributes[k])
			.map((k) => `${k}="${attributes[k]}"`)
			.join(" "),
	);
	const { data, error, loading } = useDirectiveData<MapDirectiveData>(
		"map",
		query,
		loaderOf(context),
	);
	let content: ComponentChildren;
	if (error) content = <Failure error={error} editor={context?.editorMode} />;
	else if (!data) content = loading ? <Waiting /> : null;
	else if (!data.imageUrl || !data.mapUrl)
		content = (
			<div class="wiki-directive-note">Nothing on the map matches.</div>
		);
	else
		content = (
			<AppLink href={data.mapUrl} context={context} class="wiki-map-link">
				<img
					class="wiki-map-image"
					src={data.imageUrl}
					alt={props.alt ?? mapAltText(attributes.filter)}
					loading="lazy"
				/>
			</AppLink>
		);
	return (
		<figure
			class={`wiki-directive wiki-map wiki-figure align-${look?.align ?? "none"}`}
			style={look?.width ? { width: look.width } : undefined}
		>
			{content}
			{props.caption && <figcaption>{props.caption}</figcaption>}
		</figure>
	);
}

/** A number in the text: how many features or pages match. */
export function Count(props: {
	attributes: Record<string, string>;
	context?: MarkupContext;
}) {
	const { attributes, context } = props;
	const { data, error, loading } = useDirectiveData<CountDirectiveData>(
		"count",
		attributes,
		loaderOf(context),
	);
	if (error)
		return context?.editorMode ? (
			<Failure error={error} editor inline />
		) : (
			<span class="wiki-count">?</span>
		);
	if (!data) return <span class="wiki-count">{loading ? "…" : ""}</span>;
	return <span class="wiki-count">{data.count.toLocaleString("en-GB")}</span>;
}
