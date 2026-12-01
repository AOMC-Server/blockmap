import { ErrorBox, Loading, Panel } from "@aomc-server/block-ui";
import { useAsync } from "@aomc-server/block-ui/hooks";
import { titleOfSlug } from "@blockmap/shared/wiki";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { api } from "../api";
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
import { call, useWikiPage } from "./data";
import { subscribeWiki, wikiTick } from "./live";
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
	return open ? <PageView open={open} /> : null;
}

function PageView(props: { open: OpenPage }) {
	const { open } = props;
	const state = useWikiPage(open.slug);
	const linked = useLinked(open.slug);
	const page = state.data?.found ? state.data.page : null;
	const pageId = page && !page.deleted ? page.id : null;
	const layers = layersData.value;
	const here = useMemo(
		() => (pageId === null ? [] : featuresLinkingTo(layers, pageId)),
		[layers, pageId],
	);
	const elsewhere = linkedElsewhere(
		linked.data?.features ?? [],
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
				<div class="page-panel-actions">
					<a class="btn small" href={pageHref(page?.slug ?? open.slug)}>
						Open full page
					</a>
					{page?.canEdit && (
						<a class="btn small primary" href={pageHref(page.slug, "edit")}>
							Edit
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
					<section class="page-section" role="status">
						<p class="muted">This page was deleted.</p>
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
							<OnTheMap here={here} elsewhere={elsewhere} />
							<Content
								body={page.body}
								slug={page.slug}
								onInternalLink={followMapLink}
							/>
						</>
					)
				)}
			</div>
		</Panel>
	);
}

/** Where the page's features are: a button to show those in this dimension, one for each other. */
function OnTheMap(props: {
	here: FeatureData[];
	elsewhere: { slug: string; features: LinkedFeature[] }[];
}) {
	const { here, elsewhere } = props;
	if (here.length === 0 && elsewhere.length === 0) return null;
	const dimensions = currentMap.value?.dimensions ?? [];
	return (
		<div class="page-map-links">
			{here.length > 0 && (
				<button
					type="button"
					class="btn small"
					title="Move the map to the features that link to this page"
					onClick={() => fitFeatures(here)}
				>
					Show {here.length} on the map
				</button>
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
					{group.features.length} on the map in{" "}
					{dimensions.find((d) => d.slug === group.slug)?.name ?? group.slug}
				</button>
			))}
		</div>
	);
}

/** The features that link to the page, in every dimension the viewer may see. */
function useLinked(slug: string) {
	return useAsync(
		() =>
			call(() => api.api.wiki.pages[":slug"].linked.$get({ param: { slug } })),
		[slug],
		{ refresh: wikiTick },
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
