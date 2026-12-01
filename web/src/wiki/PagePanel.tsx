import { ErrorBox, Loading, Panel } from "@aomc-server/block-ui";
import { titleOfSlug } from "@blockmap/shared/wiki";
import { useEffect, useMemo, useRef } from "preact/hooks";
import {
	fitFeatures,
	fitPoints,
	mapView,
	selectDimension,
} from "../controller";
import { pointsOf } from "../featureInfo";
import {
	closeWikiPage,
	featuresLinkingTo,
	linkedElsewhere,
	type OpenPage,
	pageOpen,
} from "../pageOpen";
import { panelResize } from "../settings";
import {
	currentMap,
	dimSlug,
	type FeatureData,
	layersData,
	visibleDimensions,
} from "../state";
import { Content } from "./Content";
import { useWikiPage } from "./data";
import { useOnMap } from "./linked";
import { subscribeWiki } from "./live";
import { followMapLink } from "./mapLinks";
import { isModifiedClick } from "./navigation";
import { pageHref } from "./route";

type LinkedFeature = {
	dimension: string;
	type: "pin" | "line" | "polygon";
	geometry: unknown;
};

/**
 * The wiki page beside the map, shown while the map's address names one (W6.3): the page's text,
 * with the features that link to it highlighted on the map (W6.4).
 */
export function PagePanel() {
	const open = pageOpen.value;
	// A new view for each page, so nothing of the last one (its data, what was fitted) carries over.
	return open ? <PageView key={open.slug} open={open} /> : null;
}

function PageView(props: { open: OpenPage }) {
	const { open } = props;
	const state = useWikiPage(open.slug);
	const page = state.data?.found ? state.data.page : null;
	const pageId = page && !page.deleted ? page.id : null;
	const onMap = useOnMap(open.slug, pageId !== null, false);
	const layers = layersData.value;
	const here = useMemo(
		() => (pageId === null ? [] : featuresLinkingTo(layers, pageId)),
		[layers, pageId],
	);
	const elsewhere = linkedElsewhere(
		onMap.linked.data?.features ?? [],
		dimSlug.value,
		visibleDimensions.value,
	);
	const text = useRef<HTMLDivElement>(null);
	const fitted = useRef<OpenPage | null>(null);

	useEffect(() => subscribeWiki(), []);

	useEffect(() => {
		const el = text.current;
		if (!el) return;
		const onClick = (e: MouseEvent) => followHashLink(e, el);
		el.addEventListener("click", onClick);
		return () => el.removeEventListener("click", onClick);
	}, []);

	useEffect(() => {
		const mv = mapView.value;
		if (!mv) return;
		mv.setPageHighlight(new Set(here.map((f) => f.id)));
		return () => mv.setPageHighlight(null);
	}, [here]);

	// Once per opening by a click: the map goes to the features, once they are loaded.
	useEffect(() => {
		if (
			!open.fit ||
			fitted.current === open ||
			pageId === null ||
			layers.length === 0
		)
			return;
		fitted.current = open;
		fitFeatures(here);
	}, [open, pageId, here, layers]);

	useEffect(() => {
		if (open.section && pageId !== null)
			scrollWithin(text.current, open.section);
	}, [open, pageId]);

	const title = page?.title ?? titleOfSlug(open.slug);
	return (
		<Panel
			resize={panelResize}
			title={title}
			class="page-panel"
			onClose={closeWikiPage}
			tabs={
				<div class="wiki-panel-actions">
					<a class="btn small" href={pageHref(page?.slug ?? open.slug)}>
						↗ Open in wiki
					</a>
					{page?.canEdit && (
						<a class="btn small primary" href={pageHref(page.slug, "edit")}>
							✎ Edit
						</a>
					)}
				</div>
			}
		>
			<div class="page-panel-text" ref={text}>
				{state.data === null ? (
					state.error ? (
						<ErrorBox message={state.error} onRetry={state.reload} />
					) : (
						<Loading />
					)
				) : !state.data.found ? (
					<section class="page-section">
						<p>
							There is no page called <strong>{title}</strong> yet.
						</p>
						<a class="btn small primary" href={pageHref(open.slug, "edit")}>
							Create this page
						</a>
					</section>
				) : page?.deleted ? (
					<section class="wiki-note wiki-deleted" role="status">
						<p>This page was deleted.</p>
						<a class="btn small" href={pageHref(page.slug, "history")}>
							History
						</a>
					</section>
				) : (
					page && (
						<>
							{page.redirectedFrom && (
								<p class="wiki-note">
									Redirected from{" "}
									<strong>{titleOfSlug(page.redirectedFrom)}</strong>
								</p>
							)}
							<Content
								body={page.body}
								page={page}
								onMap={onMap}
								compact
								mapLine={<MapLine here={here} elsewhere={elsewhere} />}
								onInternalLink={followMapLink}
							/>
						</>
					)
				)}
			</div>
		</Panel>
	);
}

/** Where the page's features are, as a line: fit the map to them here, or go to the ones in another dimension. */
function MapLine(props: {
	here: FeatureData[];
	elsewhere: { slug: string; features: LinkedFeature[] }[];
}) {
	const { here, elsewhere } = props;
	if (here.length === 0 && elsewhere.length === 0) return null;
	const dimensions = currentMap.value?.dimensions ?? [];
	return (
		<div class="wiki-map-line">
			{here.length > 0 && (
				<>
					<span>{here.length} on the map</span>
					<button
						type="button"
						class="btn small"
						title="Move the map to the features that link to this page"
						onClick={() => fitFeatures(here)}
					>
						Fit
					</button>
				</>
			)}
			{elsewhere.map((group) => (
				<button
					key={group.slug}
					type="button"
					class="btn small"
					title="Switch to this dimension and move the map to the features"
					onClick={() => {
						selectDimension(group.slug);
						fitPoints(group.features.flatMap((f) => pointsOf(f)));
					}}
				>
					{group.features.length} in{" "}
					{dimensions.find((d) => d.slug === group.slug)?.name ?? group.slug}
				</button>
			))}
		</div>
	);
}

/** Scrolls the page's text so that the heading (or footnote) with this id is at its top. */
function scrollWithin(container: HTMLElement | null, id: string) {
	if (!container) return;
	const target = [...container.querySelectorAll<HTMLElement>("[id]")].find(
		(el) => el.id === id,
	);
	target?.scrollIntoView({ block: "start" });
}

/** `#heading` links in the text (a heading's own link, footnote references) scroll within the panel. */
function followHashLink(e: MouseEvent, container: HTMLElement | null) {
	if (e.defaultPrevented || isModifiedClick(e)) return;
	const href = (e.target as Element | null)
		?.closest?.("a")
		?.getAttribute("href");
	if (!href?.startsWith("#")) return;
	e.preventDefault();
	scrollWithin(container, decodeHash(href.slice(1)));
}

function decodeHash(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}
