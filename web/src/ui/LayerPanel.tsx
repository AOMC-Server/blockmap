import { Grip, Panel, Toggle } from "@aomc-server/block-ui";
import { type CrossDrop, moveItem } from "@aomc-server/block-ui/reorder";
import type { Dye } from "@blockmap/shared/colors";
import {
	cleanStyle,
	type FeatureInput,
	type FeatureStyle,
	MAX_NAME,
} from "@blockmap/shared/features";
import { plainText } from "@blockmap/shared/wiki";
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { showNotice } from "../api";
import { goToFeature, mapView, revealLayer } from "../controller";
import { featureTitle, pointsOf, TYPE_LABEL } from "../featureInfo";
import { activeFilter, passesFilter } from "../filter";
import { type LayerMatch, searchLayers } from "../layerSearch";
import {
	createLayer,
	deleteFeature,
	deleteLayer,
	importFeatures,
	moveFeature,
	removeFeatureFromLayer,
	reorderFeatures,
	reorderLayers,
	setLayerPage,
	updateLayer,
} from "../layers";
import { boundsOf } from "../map/geometry";
import { openWikiPage } from "../pageOpen";
import { panelResize } from "../settings";
import {
	canEditMap,
	currentMap,
	editor,
	type FeatureData,
	isLayerFull,
	isLayerHidden,
	isModerator,
	type LayerData,
	layerLimitReached,
	layersData,
	resetLayers,
	setLayersHidden,
	showOnlyLayer,
	sidePanel,
	toggleLayer,
	user,
} from "../state";
import { createObjectPage, introduction } from "../wiki/objectPage";
import { usePageSearch } from "../wiki/pageSearch";
import { DyePicker } from "./DyePicker";
import { Banner } from "./icons";
import { layerSharingFor } from "./LayerSharing";
import { PageLinkForm } from "./PagePicker";
import { PlayerHead } from "./PlayerHead";
import { StyleControls } from "./StyleControls";

/** Layers that are expanded in the list; kept when the panel is closed and reopened. */
const openLayers = signal<Set<number>>(new Set());

/** The pages a search lists at first, and how many more each "More" adds. */
const PAGE_RESULTS = 3;
const MORE_PAGES = 10;

/** Opens a wiki page. Until the map can show pages in its side panel, the page opens in the wiki. */
const openPage = (slug: string) => openWikiPage(slug, null, true);

function toggleOpen(id: number) {
	const next = new Set(openLayers.value);
	if (!next.delete(id)) next.add(id);
	openLayers.value = next;
}

function zoomToLayer(l: LayerData) {
	const mv = mapView.value;
	if (!mv || l.features.length === 0) return;
	revealLayer(l.id);
	mv.fitBounds(boundsOf(l.features.flatMap(pointsOf)), { padding: 100 });
}

const hoverFeature = (id: number | null) =>
	mapView.value?.setHoveredFeature(id);

function LayerForm(props: {
	initial?: LayerData;
	onDone: () => void;
	/** Without a cancel button the form is saved or left by other means. */
	showCancel?: boolean;
}) {
	const l = props.initial;
	const [name, setName] = useState(l?.name ?? "");
	const [color, setColor] = useState<Dye>(l?.color ?? "red");
	const [hidden, setHidden] = useState(l?.hiddenByDefault ?? false);
	const [priv, setPriv] = useState(l?.visibility === "private");
	const [style, setStyle] = useState<FeatureStyle>(l?.style ?? {});
	const [busy, setBusy] = useState(false);
	// Whoever creates a layer may make it private; afterwards that is up to its creator or a moderator.
	const canSetVisibility = !l || l.canManage;

	const submit = async (e: Event) => {
		e.preventDefault();
		if (!name.trim() || busy) return;
		setBusy(true);
		const visibility = priv ? "private" : "public";
		let ok = false;
		try {
			ok = l
				? await updateLayer(l.id, {
						name: name.trim(),
						color,
						hiddenByDefault: hidden,
						visibility,
						style: cleanStyle(style),
					})
				: (await createLayer({
						name: name.trim(),
						color,
						hiddenByDefault: hidden,
						visibility,
						style: cleanStyle(style),
					})) !== null;
		} finally {
			setBusy(false);
		}
		if (ok) props.onDone();
	};

	return (
		<form class="layer-form" onSubmit={submit}>
			<input
				type="text"
				value={name}
				maxLength={MAX_NAME}
				placeholder="Layer name"
				aria-label="Layer name"
				onInput={(e) => setName(e.currentTarget.value)}
			/>
			<DyePicker
				label="Colour"
				value={color}
				onChange={(d) => d && setColor(d)}
			/>
			<details class="layer-style">
				<summary>Default line and area style</summary>
				<p class="hint">
					Applies to lines and areas in this layer unless overridden per
					feature.
				</p>
				<StyleControls
					kind="layer"
					style={style}
					color={color}
					onChange={setStyle}
				/>
			</details>
			<Toggle
				inline
				checked={hidden}
				onChange={setHidden}
				label="Hidden by default"
			/>
			<Toggle
				inline
				checked={priv}
				disabled={!canSetVisibility}
				onChange={setPriv}
				label="Private (only invited members and moderators)"
				title={
					canSetVisibility
						? undefined
						: "Only the layer's creator or a moderator can change this"
				}
			/>
			<div class="group">
				<button
					type="submit"
					class="btn primary"
					disabled={busy || !name.trim()}
				>
					{l ? "Save" : "Create"}
				</button>
				{props.showCancel !== false && (
					<button type="button" class="btn" onClick={props.onDone}>
						Cancel
					</button>
				)}
			</div>
		</form>
	);
}

/** Picks a JSON file of features. `replace` swaps out everything in the layer instead of adding to it. */
function ImportButton(props: { layer: LayerData; replace: boolean }) {
	const { replace } = props;
	return (
		<label
			class="btn small"
			title={
				replace
					? "Replace all features in this layer with a JSON file"
					: "Append features from a JSON file to this layer"
			}
		>
			{replace ? "Import (replace)" : "Import"}
			<input
				type="file"
				accept="application/json,.json"
				hidden
				onChange={async (e) => {
					const input = e.currentTarget;
					const file = input.files?.[0];
					input.value = "";
					if (!file) return;
					if (
						replace &&
						!confirm(
							"Replace ALL features in this layer with the imported ones?",
						)
					)
						return;
					let data: FeatureInput[];
					try {
						data = JSON.parse(await file.text());
					} catch {
						showNotice("Invalid JSON file.", "error");
						return;
					}
					const out = await importFeatures(props.layer.id, data, replace);
					if (out) showNotice(`Imported ${out.imported} features.`);
				}}
			/>
		</label>
	);
}

/** Everything about a layer that is not its features: details, sharing, import and export, deletion. */
function LayerSettings(props: {
	layer: LayerData;
	editable: boolean;
	onBack: () => void;
}) {
	const { layer: l, editable, onBack } = props;
	const mayDelete = isModerator.value || l.features.length === 0;
	return (
		<div class="layer-settings">
			<div class="settings-head">
				<button type="button" class="btn small" onClick={onBack}>
					← Back
				</button>
				<h3>Layer settings</h3>
			</div>

			{editable && (
				<section>
					<h4 class="section-title">Details</h4>
					<LayerForm initial={l} onDone={onBack} showCancel={false} />
				</section>
			)}

			{editable && (
				<section>
					<h4 class="section-title">Wiki page</h4>
					<PageLinkForm
						key={`${l.page?.id ?? 0}:${l.page?.section ?? ""}`}
						label={`Wiki page of ${l.name}`}
						link={l.page}
						save={(page) => setLayerPage(l.id, page)}
						create={{
							label: "Create wiki page",
							run: () =>
								createObjectPage(l.name, introduction(l.name, "layer")),
						}}
					/>
				</section>
			)}

			{editable && l.visibility === "private" && l.canManage && (
				<section>
					<h4 class="section-title">Access</h4>
					<p class="hint">Manage who can view and edit this private layer.</p>
					<button
						type="button"
						class="btn small"
						onClick={() => {
							layerSharingFor.value = { layerId: l.id, name: l.name };
						}}
					>
						Manage sharing
					</button>
				</section>
			)}

			<section>
				<h4 class="section-title">Data</h4>
				<p class="hint">
					Export features to JSON or import from an exported file.
				</p>
				<div class="settings-actions">
					<a
						class="btn small"
						href={`/api/layers/${l.id}/export`}
						download={`${l.name}.json`}
					>
						Export
					</a>
					{editable && <ImportButton layer={l} replace={false} />}
					{editable && <ImportButton layer={l} replace={true} />}
				</div>
				{editable && (
					<p class="hint">
						Import appends to existing features. Import (replace) overwrites all
						features in this layer.
					</p>
				)}
			</section>

			{editable && l.canManage && (
				<section class="danger-zone">
					<h4 class="section-title">Danger zone</h4>
					{mayDelete ? (
						<button
							type="button"
							class="btn small danger"
							onClick={async () => {
								const text =
									l.features.length > 0
										? `Delete layer "${l.name}"? Features whose home it is will be deleted with it.`
										: `Delete layer "${l.name}"?`;
								if (confirm(text)) await deleteLayer(l.id);
							}}
						>
							Delete layer
						</button>
					) : (
						<p class="hint">
							Only moderators can delete a layer that has features.
						</p>
					)}
				</section>
			)}
		</div>
	);
}

function LayerRow(props: {
	match: LayerMatch;
	filtering: boolean;
	/** Position among the layers, and how many there are; set when the layers can be reordered. */
	position?: { index: number; count: number };
	onMove: (from: number, to: number) => void;
}) {
	const l = props.match.layer;
	const features = props.match.features;
	const open = props.filtering || openLayers.value.has(l.id);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const editable = l.canEdit && canEditMap.value;
	const maxFeatures = currentMap.value?.limits.maxFeaturesPerLayer;
	const full = isLayerFull(l);
	const hidden = isLayerHidden(l);
	const filtered = activeFilter.value !== null;
	// With a filter on, the count is of the listed features that it lets through.
	const shownCount = filtered
		? features.filter(passesFilter).length
		: features.length;
	const homeFeatures = l.features.filter((f) => f.layerId === l.id);
	// A search shows only some of the features, so their order cannot be changed meanwhile.
	const featureOrder =
		editable && !props.filtering && homeFeatures.length > 1
			? homeFeatures.map((f) => f.id)
			: null;

	/** Layers of the dimension that a feature of this one can be moved to. */
	const targets = editable
		? layersData.value.filter((t) => t.id !== l.id && t.canEdit)
		: [];

	async function moveTo(
		f: FeatureData,
		t: LayerData,
		index: number | null = null,
	) {
		if (!(await moveFeature(f.id, t.id, f.revisionId, index))) return;
		if (isLayerHidden(t)) setLayersHidden([t], false);
		showNotice(`Moved “${featureTitle(f)}” to ${t.name}.`);
	}

	/** Dragging a feature onto another layer of the list. */
	const dropOn = (f: FeatureData): CrossDrop | undefined =>
		editable && f.layerId === l.id && targets.length > 0
			? {
					rows: ".features > li:not(.muted)",
					accepts: (id) => {
						const t = targets.find((x) => x.id === Number(id));
						return !!t && !isLayerFull(t);
					},
					onDrop: (id, index) => {
						const t = targets.find((x) => x.id === Number(id));
						if (t) void moveTo(f, t, index);
					},
				}
			: undefined;

	return (
		<li
			class={`layer ${open ? "open" : ""} ${hidden ? "hidden" : ""}`}
			data-drop-target={l.id}
		>
			<div class="layer-head">
				{props.position && (
					<Grip
						id={`layer-${l.id}`}
						label={l.name}
						index={props.position.index}
						count={props.position.count}
						onMove={props.onMove}
					/>
				)}
				<input
					type="checkbox"
					class="switch"
					checked={!hidden}
					aria-label={`Show ${l.name}`}
					onChange={() => toggleLayer(l)}
				/>
				<Banner dye={l.color} />
				<button
					type="button"
					class="plain layer-name"
					onClick={() => toggleOpen(l.id)}
					aria-expanded={open}
				>
					<span class="layer-title">{l.name}</span>
					{l.visibility === "private" && (
						<span class="badge" title="Only invited members and moderators">
							private
						</span>
					)}
					<span
						class="count"
						title={
							filtered
								? `${shownCount} of ${l.features.length} ${props.filtering ? "match your search and filter" : "shown by your filter"}`
								: undefined
						}
					>
						{props.filtering || filtered
							? `${shownCount}/${l.features.length}`
							: l.features.length}
					</span>
					<span class="chevron" aria-hidden="true">
						{open ? "▼" : "▶"}
					</span>
				</button>
			</div>

			{open && (
				<div class="layer-body">
					{settingsOpen ? (
						<LayerSettings
							layer={l}
							editable={editable}
							onBack={() => setSettingsOpen(false)}
						/>
					) : (
						<div class="group layer-actions">
							{editable && (
								<button
									type="button"
									class="btn small primary"
									disabled={full}
									title={
										full
											? `This layer is full (${maxFeatures} features)`
											: undefined
									}
									onClick={() => {
										editor.value = { mode: "create", layerId: l.id };
									}}
								>
									Add feature
								</button>
							)}
							{l.features.length > 0 && (
								<button
									type="button"
									class="btn small"
									title="Fit map view to this layer's features"
									onClick={() => zoomToLayer(l)}
								>
									Zoom to
								</button>
							)}
							{layersData.value.length > 1 && (
								<button
									type="button"
									class="btn small"
									title="Hide all other layers"
									onClick={() => showOnlyLayer(l)}
								>
									Only this
								</button>
							)}
							<button
								type="button"
								class="btn small"
								title="Layer settings, sharing, and import/export"
								onClick={() => setSettingsOpen(true)}
							>
								Settings
							</button>
						</div>
					)}

					{!settingsOpen && (
						<ul class="features">
							{features.map((f, i) => {
								const linked = f.layerId !== l.id;
								const home = layersData.value.find((h) => h.id === f.layerId);
								const homeEditable = !!home && home.canEdit && canEditMap.value;
								const filteredOut = filtered && !passesFilter(f);
								return (
									<li
										key={f.id}
										class={filteredOut ? "filtered-out" : undefined}
										title={filteredOut ? "Hidden by your filter" : undefined}
										onMouseEnter={() => hoverFeature(f.id)}
										onMouseLeave={() => hoverFeature(null)}
									>
										{!linked && (featureOrder || dropOn(f)) && (
											<Grip
												id={`feature-${f.id}`}
												label={f.name || TYPE_LABEL[f.type]}
												index={i}
												count={featureOrder?.length ?? 0}
												onMove={(from, to) =>
													featureOrder &&
													void reorderFeatures(
														l.id,
														moveItem(featureOrder, from, to),
													)
												}
												cross={dropOn(f)}
											/>
										)}
										<button
											type="button"
											class="plain feature-link"
											onClick={() => goToFeature(f)}
										>
											<Banner dye={f.color ?? home?.color ?? l.color} />
											<span class="type">{TYPE_LABEL[f.type]}</span>
											<span class="feature-name">
												{f.name || <em>unnamed</em>}
											</span>
											{linked && (
												<span
													class="badge"
													title={`Shown here from “${home?.name ?? "another layer"}”`}
												>
													↗
												</span>
											)}
											{f.owner && <PlayerHead player={f.owner} size={18} />}
										</button>
										{(editable || homeEditable) && (
											<span class="feature-actions">
												{homeEditable && (
													<button
														type="button"
														class="plain link"
														onClick={() => {
															editor.value = {
																mode: "edit",
																layerId: f.layerId,
																featureId: f.id,
															};
														}}
													>
														edit
													</button>
												)}
												{!linked && editable && (
													<button
														type="button"
														class="plain link"
														onClick={async () => {
															if (confirm(`Delete "${featureTitle(f)}"?`))
																await deleteFeature(f.id);
														}}
													>
														delete
													</button>
												)}
												{linked && editable && (
													<button
														type="button"
														class="plain link"
														title={`Stop showing it in “${l.name}”`}
														onClick={() =>
															void removeFeatureFromLayer(f.id, l.id)
														}
													>
														remove
													</button>
												)}
											</span>
										)}
									</li>
								);
							})}
							{features.length === 0 && <li class="muted">No features yet.</li>}
						</ul>
					)}
				</div>
			)}
		</li>
	);
}

export function LayerPanel() {
	const [creating, setCreating] = useState(false);
	const [query, setQuery] = useState("");
	const layers = layersData.value;
	const filtering = query.trim() !== "";
	const matches = searchLayers(layers, query);
	const canReorder = canEditMap.value && !filtering && layers.length > 1;
	const maxLayers = currentMap.value?.limits.maxLayersPerUser;
	const layersFull = layerLimitReached.value;
	const featureCount = matches.reduce((sum, m) => sum + m.features.length, 0);
	const [shownPages, setShownPages] = useState(PAGE_RESULTS);
	const searched = query.trim();
	// A new search starts with the first few again.
	useEffect(() => {
		if (searched !== "") setShownPages(PAGE_RESULTS);
	}, [searched]);
	// One more than is shown is asked for, to know whether there are more.
	const pages = usePageSearch(filtering ? query : "", shownPages + 1);
	const morePages = (pages.items?.length ?? 0) > shownPages;

	// The row's hover highlight must not outlive the list.
	useEffect(() => () => hoverFeature(null), []);

	return (
		<Panel
			title="Layers"
			resize={panelResize}
			onClose={() => (sidePanel.value = null)}
		>
			{canEditMap.value && (
				<div class="new-layer">
					{creating ? (
						<LayerForm onDone={() => setCreating(false)} />
					) : (
						<button
							type="button"
							class="btn wide"
							disabled={layersFull}
							title={
								layersFull
									? `You've reached the limit of ${maxLayers} layers`
									: undefined
							}
							onClick={() => setCreating(true)}
						>
							+ New layer
						</button>
					)}
				</div>
			)}
			{!user.value && <p class="muted">Log in to add or edit layers.</p>}
			{layers.length > 0 && (
				<div class="layer-tools">
					<input
						type="text"
						value={query}
						placeholder="Search layers and features"
						aria-label="Search layers and features"
						onInput={(e) => setQuery(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape" && query) {
								e.stopPropagation();
								setQuery("");
							}
						}}
					/>
					{layers.length > 1 && !filtering && (
						<div class="layer-bulk">
							<button
								type="button"
								class="plain link"
								onClick={() => setLayersHidden(layers, false)}
							>
								Show all
							</button>
							<button
								type="button"
								class="plain link"
								onClick={() => setLayersHidden(layers, true)}
							>
								Hide all
							</button>
							<button
								type="button"
								class="plain link"
								title="Reset layers to their default visibility"
								onClick={() => resetLayers(layers)}
							>
								Reset defaults
							</button>
						</div>
					)}
					{filtering && (
						<p class="hint">
							{featureCount} feature{featureCount === 1 ? "" : "s"} in{" "}
							{matches.length} layer{matches.length === 1 ? "" : "s"}
						</p>
					)}
				</div>
			)}
			{filtering && (
				<section class="page-results" aria-label="Pages">
					<h4 class="section-title">Pages</h4>
					{pages.items && pages.items.length > 0 && (
						<ul>
							{pages.items.slice(0, shownPages).map((p) => (
								<li key={p.id}>
									<button
										type="button"
										class="plain page-result"
										onClick={() => openPage(p.slug)}
									>
										<span class="page-option-title">{p.title}</span>
										{p.summary !== "" && (
											<span class="page-option-summary">
												{plainText(p.summary)}
											</span>
										)}
									</button>
								</li>
							))}
						</ul>
					)}
					{morePages && (
						<button
							type="button"
							class="btn small page-results-more"
							disabled={pages.pending}
							onClick={() => setShownPages((n) => n + MORE_PAGES)}
						>
							{pages.pending ? "Loading…" : "More"}
						</button>
					)}
					{pages.error && <p class="error-text">{pages.error}</p>}
					{pages.pending && (pages.items?.length ?? 0) === 0 && (
						<p class="muted hint">Searching pages…</p>
					)}
					{!pages.pending &&
						!pages.error &&
						(pages.items?.length ?? 0) === 0 && (
							<p class="muted hint">No pages match.</p>
						)}
				</section>
			)}
			<ul class="layers">
				{matches.map((m, i) => (
					<LayerRow
						key={m.layer.id}
						match={m}
						filtering={filtering}
						position={
							canReorder ? { index: i, count: matches.length } : undefined
						}
						onMove={(from, to) =>
							void reorderLayers(moveItem(layers, from, to).map((l) => l.id))
						}
					/>
				))}
			</ul>
			{layers.length === 0 && (
				<p class="muted">No layers in this dimension yet.</p>
			)}
			{layers.length > 0 && matches.length === 0 && (
				<p class="muted">No matches for “{query.trim()}”.</p>
			)}
		</Panel>
	);
}
