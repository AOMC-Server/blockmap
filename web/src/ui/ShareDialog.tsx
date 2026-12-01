import { Modal, Toggle } from "@aomc-server/block-ui";
import type { ShareView } from "@blockmap/shared/schemas";
import { titleOfSlug } from "@blockmap/shared/wiki";
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { api, attempt } from "../api";
import { copyText } from "../clipboard";
import { mapView } from "../controller";
import { activeFilter } from "../filter";
import { pageOpen } from "../pageOpen";
import { currentMap, dimSlug, isLayerHidden, layersData, rev } from "../state";

export const shareOpen = signal(false);

/** What would be shared right now, or null before the map is up. */
function currentView(includeLayers: boolean): ShareView | null {
	const mv = mapView.value;
	const dim = dimSlug.value;
	if (!mv || !dim) return null;
	const v = mv.getView();
	const filter = activeFilter.value?.text;
	const page = pageOpen.value;
	return {
		dim,
		x: Math.round(v.centerX),
		z: Math.round(v.centerZ),
		zoom: Math.round(v.zoom * 100) / 100,
		...(rev.value === null ? {} : { rev: rev.value }),
		...(includeLayers
			? {
					layers: layersData.value
						.filter((l) => !isLayerHidden(l))
						.map((l) => l.id),
				}
			: {}),
		...(filter === undefined ? {} : { filter }),
		...(page === null ? {} : { page: page.slug }),
		...(page?.section ? { section: page.section } : {}),
	};
}

type LinkState =
	| { phase: "making" }
	| { phase: "ready"; url: string }
	| { phase: "failed"; error: string };

/** Makes a short link to the view on screen: the place, zoom, dimension, revision, layers and filter. */
export function ShareDialog() {
	const [includeLayers, setIncludeLayers] = useState(true);
	const [includeFilter, setIncludeFilter] = useState(true);
	// The view as it was when the dialog opened; panning behind it changes nothing.
	const [snapshot] = useState(() => currentView(true));
	const [link, setLink] = useState<LinkState>({ phase: "making" });
	const close = () => {
		shareOpen.value = false;
	};

	const view: ShareView | null = snapshot && {
		...snapshot,
		layers: includeLayers ? snapshot.layers : undefined,
		filter: includeFilter ? snapshot.filter : undefined,
	};
	const key = JSON.stringify(view);

	useEffect(() => {
		if (!view) return;
		let cancelled = false;
		setLink({ phase: "making" });
		void attempt(() => api.api.links.$post({ json: view })).then((res) => {
			if (cancelled) return;
			setLink(
				res.ok
					? { phase: "ready", url: res.body.url }
					: { phase: "failed", error: res.error },
			);
		});
		return () => {
			cancelled = true;
		};
	}, [key]);

	if (!view) return null;
	const dimension = currentMap.value?.dimensions.find(
		(d) => d.slug === view.dim,
	);
	const shown = snapshot?.layers?.length ?? 0;
	const filter = snapshot?.filter;
	const total = layersData.value.length;

	return (
		<Modal title="Share this view" onClose={close}>
			<dl class="share-summary">
				<dt>Dimension</dt>
				<dd>{dimension?.name ?? view.dim}</dd>
				<dt>Position</dt>
				<dd>
					{view.x}, {view.z} <span class="muted">(zoom {view.zoom})</span>
				</dd>
				{view.rev !== undefined && (
					<>
						<dt>Revision</dt>
						<dd>
							{view.rev} <span class="muted">(historical)</span>
						</dd>
					</>
				)}
				<dt>Layers</dt>
				<dd>
					{includeLayers ? `${shown} of ${total} shown` : "Default visibility"}
				</dd>
				{filter !== undefined && (
					<>
						<dt>Filter</dt>
						<dd>{includeFilter ? filter : "None"}</dd>
					</>
				)}
				{view.page !== undefined && (
					<>
						<dt>Page</dt>
						<dd>
							{titleOfSlug(view.page)}
							{view.section !== undefined && <> § {view.section}</>}
						</dd>
					</>
				)}
			</dl>
			<Toggle
				inline
				checked={includeLayers}
				onChange={setIncludeLayers}
				label="Include my current layer visibility"
			/>
			{filter !== undefined && (
				<Toggle
					inline
					checked={includeFilter}
					onChange={setIncludeFilter}
					label="Include the feature filter"
				/>
			)}
			<div class="copy-row share-link">
				<input
					type="text"
					readOnly
					aria-label="Short link"
					value={link.phase === "ready" ? link.url : ""}
					placeholder={link.phase === "making" ? "Creating link…" : ""}
					onFocus={(e) => e.currentTarget.select()}
				/>
				<button
					type="button"
					class="btn primary"
					disabled={link.phase !== "ready"}
					onClick={() =>
						link.phase === "ready" && void copyText(link.url, "Link copied")
					}
				>
					Copy
				</button>
			</div>
			{link.phase === "failed" && (
				<p class="error-text">Failed to create link: {link.error}</p>
			)}
		</Modal>
	);
}
