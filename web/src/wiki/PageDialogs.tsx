import { Field, Modal, Segmented, Tabs, Toggle } from "@aomc-server/block-ui";
import {
	type AsyncState,
	useAsync,
	useDebounced,
} from "@aomc-server/block-ui/hooks";
import type { PageLinkView } from "@blockmap/shared/pageLinks";
import type { Player } from "@blockmap/shared/players";
import {
	parseBody,
	slugOf,
	titleError,
	titleOfSlug,
} from "@blockmap/shared/wiki";
import type { DirectiveFeature, WikiPage } from "@blockmap/shared/wikiApi";
import { useEffect, useState } from "preact/hooks";
import { api, attempt, showNotice } from "../api";
import { TYPE_LABEL } from "../featureInfo";
import { dimSlug, visibleDimensions } from "../state";
import { PlayerHead } from "../ui/PlayerHead";
import { PlayerSearch } from "../ui/PlayerPicker";
import { wikiDialog } from "./dialogs";
import { reloadWiki } from "./live";
import {
	featureState,
	hasPopupText,
	linkMapTarget,
	linksElsewhere,
	type MapTarget,
	newPageBody,
	searchFeatures,
	targetLabel,
} from "./mapTargets";
import { navigate } from "./navigation";
import { sectionChoices } from "./pageLinks";
import { fetchPage } from "./pageSearch";
import { pageHref } from "./route";
import { wikiLocation } from "./router";

/** A link within the wiki opens the page in this tab (the dialog closes); other clicks go as usual. */
function openPage(e: MouseEvent, slug: string, close: () => void) {
	if (e.metaKey || e.ctrlKey || e.shiftKey) return;
	e.preventDefault();
	close();
	navigate(pageHref(slug));
}

/** The dialogs of the wiki, one at a time: the one `dialogs.ts` opened. Mounted once, in the wiki. */
export function WikiDialogs() {
	const pathname = wikiLocation.value.pathname;
	useEffect(() => {
		wikiDialog.value = null;
	}, [pathname]);
	const dialog = wikiDialog.value;
	if (dialog === null) return null;
	const close = () => {
		wikiDialog.value = null;
	};
	return dialog.kind === "new" ? (
		<NewPageDialog onClose={close} />
	) : (
		<LinkDialog page={dialog.page} onClose={close} />
	);
}

const dimensionName = (slug: string) =>
	visibleDimensions.value.find((d) => d.slug === slug)?.name ?? slug;

/** A feature's layer, dimension and coordinates, as one line. */
const whereOf = (f: DirectiveFeature) =>
	[
		f.layer.name,
		dimensionName(f.dimension),
		`${f.coordinates[0]}, ${f.coordinates[1]}`,
	].join(" · ");

/** The names of features, quoted and joined, for a message. */
const namesOf = (features: DirectiveFeature[]) =>
	features.map((f) => `“${f.name || TYPE_LABEL[f.type]}”`).join(", ");

/** The popup text warning: the page link replaces it. */
function PopupWarning(props: { features: DirectiveFeature[] }) {
	const { features } = props;
	if (features.length === 0) return null;
	return (
		<p class="wiki-note" role="note">
			{namesOf(features)}{" "}
			{features.length === 1 ? "has popup text" : "have popup text"}. Linking
			replaces it with the page.
		</p>
	);
}

/** A feature's name, then its type, layer, dimension and coordinates, and what it links to now when that is another page. */
function FeatureRow(props: {
	feature: DirectiveFeature;
	linkingTo: string | null;
}) {
	const { feature: f, linkingTo } = props;
	const other = linkingTo === null ? null : linksElsewhere(f, linkingTo);
	return (
		<>
			<span class="dialog-result-title">{f.name || TYPE_LABEL[f.type]}</span>
			<span class="dialog-result-summary">
				{TYPE_LABEL[f.type]} · {whereOf(f)}
				{hasPopupText(f) && " · has popup text"}
			</span>
			{other && (
				<span class="dialog-result-summary">
					Currently shows “{other.title}”
				</span>
			)}
		</>
	);
}

/**
 * Features found by name, across the dimensions, picked with a click. The picks are kept below the
 * results, so they stay in view while another search runs.
 */
function FeaturePicker(props: {
	value: DirectiveFeature[];
	onChange: (features: DirectiveFeature[]) => void;
	/** The page being linked, so that features which show another page can be told apart. */
	linkingTo: string | null;
}) {
	const { value, onChange } = props;
	const [text, setText] = useState("");
	const query = useDebounced(text.trim(), 250);
	const found = useAsync(
		query === "" ? null : (signal) => searchFeatures(query, signal),
		[query],
	);
	const rows = found.data?.rows ?? [];
	const picked = new Set(value.map((f) => f.id));
	const toggle = (f: DirectiveFeature) =>
		onChange(
			picked.has(f.id) ? value.filter((x) => x.id !== f.id) : [...value, f],
		);
	const searching = query !== "" && (query !== text.trim() || found.loading);

	return (
		<div class="feature-picker">
			<Field
				label="Feature name"
				hint="Part of the name is enough. Features of every dimension are searched."
			>
				<input
					type="search"
					value={text}
					maxLength={100}
					placeholder="Search features by name"
					autocomplete="off"
					spellcheck={false}
					onInput={(e) => setText(e.currentTarget.value)}
				/>
			</Field>
			{found.error && (
				<p class="error-text" role="alert">
					{found.error}
				</p>
			)}
			{searching && <p class="muted">Searching…</p>}
			{query !== "" && !searching && found.data && rows.length === 0 && (
				<p class="muted">No feature has a name like that.</p>
			)}
			{rows.length > 0 && (
				<ul class="dialog-results" aria-label="Features found">
					{rows.map((f) => (
						<li key={f.id}>
							<button
								type="button"
								class={
									picked.has(f.id) ? "dialog-result active" : "dialog-result"
								}
								aria-pressed={picked.has(f.id)}
								onClick={() => toggle(f)}
							>
								<FeatureRow feature={f} linkingTo={props.linkingTo} />
							</button>
						</li>
					))}
				</ul>
			)}
			{found.data && found.data.total > rows.length && (
				<p class="muted">
					Showing {rows.length} of {found.data.total}. Type more of the name to
					narrow it down.
				</p>
			)}
			{value.length > 0 && (
				<ul class="feature-chosen" aria-label="Chosen features">
					{value.map((f) => (
						<li key={f.id} class="feature-chosen-row">
							<span class="feature-chosen-text">
								<FeatureRow feature={f} linkingTo={null} />
							</span>
							<button
								type="button"
								class="btn small close"
								aria-label={`Remove ${f.name || TYPE_LABEL[f.type]}`}
								onClick={() => toggle(f)}
							>
								×
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

type LayerChoice = {
	id: number;
	name: string;
	page: PageLinkView | null;
};

/** The layers of a dimension that the viewer may edit. */
function useEditableLayers(dim: string | null): AsyncState<LayerChoice[]> {
	return useAsync(
		dim === null
			? null
			: async (signal) => {
					const res = await attempt(() =>
						api.api.layers.$get({ query: { dim } }, { init: { signal } }),
					);
					if (!res.ok) throw new Error(res.error);
					return res.body.layers
						.filter((l) => l.canEdit)
						.map((l) => ({
							id: l.id,
							name: l.name,
							page: l.page,
						}));
				},
		[dim],
	);
}

/** A layer to link: first its dimension (when there is more than one), then the layer. */
function LayerPicker(props: {
	value: LayerChoice | null;
	onChange: (layer: LayerChoice | null) => void;
	linkingTo: string | null;
}) {
	const { value, onChange } = props;
	const dims = visibleDimensions.value;
	const [dim, setDim] = useState(() => dimSlug.value ?? dims[0]?.slug ?? null);
	const layers = useEditableLayers(dim);
	const list = layers.data ?? [];
	const other =
		value?.page && props.linkingTo !== null
			? linksElsewhere({ page: value.page }, props.linkingTo)
			: null;
	return (
		<>
			{dims.length > 1 && (
				<Field label="Dimension">
					<select
						value={dim ?? ""}
						onChange={(e) => {
							setDim(e.currentTarget.value);
							onChange(null);
						}}
					>
						{dims.map((d) => (
							<option key={d.slug} value={d.slug}>
								{d.name}
							</option>
						))}
					</select>
				</Field>
			)}
			{layers.error && (
				<p class="error-text" role="alert">
					{layers.error}
				</p>
			)}
			<Field
				label="Layer"
				hint={
					layers.data !== null && list.length === 0
						? "You can't edit a layer in this dimension."
						: other
							? `The layer shows “${other.title}” now; this replaces it.`
							: undefined
				}
			>
				<select
					value={value?.id ?? ""}
					disabled={layers.data === null}
					onChange={(e) => {
						const id = Number(e.currentTarget.value);
						onChange(list.find((l) => l.id === id) ?? null);
					}}
				>
					<option value="">
						{layers.data === null ? "Loading…" : "Choose a layer"}
					</option>
					{list.map((l) => (
						<option key={l.id} value={l.id}>
							{l.name}
						</option>
					))}
				</select>
			</Field>
		</>
	);
}

/** A player whose page is shown: searched by name, then shown as a chip with a remove button. */
function PlayerPicker(props: {
	value: Player | null;
	onChange: (player: Player | null) => void;
}) {
	const { value } = props;
	return value ? (
		<div class="player-chips">
			<span class="chip player-chip">
				<PlayerHead player={value} size={18} />
				<span class="player-chip-name">{value.name}</span>
				<button
					type="button"
					class="plain player-chip-remove"
					aria-label={`Remove ${value.name}`}
					onClick={() => props.onChange(null)}
				>
					×
				</button>
			</span>
		</div>
	) : (
		<PlayerSearch
			label="Player"
			placeholder="Search players"
			allowNew={false}
			onPick={props.onChange}
		/>
	);
}

type Showing = "none" | "features" | "layer" | "player";

const SHOWING: readonly Showing[] = ["none", "features", "layer", "player"];
const SHOWING_NAMES: Record<Showing, string> = {
	none: "None",
	features: "Features",
	layer: "A layer",
	player: "A player",
};

/**
 * "New page": a title; optionally what on the map shows the page (features, a layer or a player);
 * then the editor. Features that have popup text keep it in the page when they are only one.
 */
function NewPageDialog(props: { onClose: () => void }) {
	const [title, setTitle] = useState("");
	const [showing, setShowing] = useState<Showing>("none");
	const [features, setFeatures] = useState<DirectiveFeature[]>([]);
	const [layer, setLayer] = useState<LayerChoice | null>(null);
	const [player, setPlayer] = useState<Player | null>(null);
	const [keepText, setKeepText] = useState(true);
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState<{
		message: string;
		slug?: string;
	} | null>(null);

	const clean = title.trim();
	const problem = clean === "" ? null : titleError(clean);
	const target: MapTarget | null =
		showing === "features" && features.length > 0
			? { kind: "features", features }
			: showing === "layer" && layer
				? { kind: "layer", id: layer.id, name: layer.name }
				: showing === "player" && player
					? { kind: "player", player }
					: null;
	const withText = showing === "features" ? features.filter(hasPopupText) : [];
	const moving = withText.length === 1 && keepText;
	const ready =
		!busy &&
		clean !== "" &&
		problem === null &&
		(showing === "none" || target !== null);

	const create = async () => {
		if (!ready) return;
		setBusy(true);
		setFailure(null);
		let popup: string | null = null;
		const [only] = withText;
		if (moving && only) {
			const state = await featureState(only.id);
			if (!state.ok) {
				setFailure({ message: state.error });
				setBusy(false);
				return;
			}
			popup = state.popup;
		}
		const res = await attempt(() =>
			api.api.wiki.pages.$post({
				json: { title: clean, body: newPageBody(target, popup) },
			}),
		);
		if (!res.ok) {
			const taken = res.detail as { reason?: unknown; slug?: unknown } | null;
			setFailure(
				res.status === 409 &&
					taken?.reason === "title_taken" &&
					typeof taken.slug === "string"
					? {
							message: `There is already a page called “${titleOfSlug(taken.slug)}”.`,
							slug: taken.slug,
						}
					: { message: res.error },
			);
			setBusy(false);
			return;
		}
		reloadWiki();
		const made = res.body;
		const problems = target
			? await linkMapTarget(target, {
					slug: made.slug,
					title: made.title,
					section: null,
				})
			: [];
		if (problems.length > 0) showNotice(problems.join(" "), "error");
		else if (target)
			showNotice(`Linked “${made.title}” to ${targetLabel(target)}.`);
		props.onClose();
		navigate(pageHref(made.slug, "edit"));
	};

	return (
		<Modal
			title="New page"
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						disabled={!ready}
						onClick={() => void create()}
					>
						{busy ? "Creating…" : "Create page"}
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<form
				class="block-builder"
				onSubmit={(e) => {
					e.preventDefault();
					void create();
				}}
			>
				<Field
					label="Title"
					hint={
						problem === null && clean !== ""
							? `Its address: /wiki/${slugOf(clean)}`
							: undefined
					}
				>
					<input
						type="text"
						value={title}
						maxLength={200}
						autocomplete="off"
						onInput={(e) => {
							setTitle(e.currentTarget.value);
							setFailure(null);
						}}
					/>
				</Field>
				{problem && (
					<p class="error-text" role="alert">
						{problem}
					</p>
				)}
				{failure && (
					<p class="error-text" role="alert">
						{failure.message}{" "}
						{failure.slug && (
							<a
								href={pageHref(failure.slug)}
								onClick={(e) =>
									openPage(e, failure.slug as string, props.onClose)
								}
							>
								Open that page
							</a>
						)}
					</p>
				)}

				<div class="field flow">
					<span class="label">Show it on the map (optional)</span>
					<Segmented
						label="Show it on the map"
						small
						value={showing}
						options={SHOWING}
						names={SHOWING_NAMES}
						onChange={setShowing}
					/>
				</div>
				{showing === "features" && (
					<>
						<FeaturePicker
							value={features}
							onChange={(next) => {
								setFeatures(next);
								setKeepText(true);
							}}
							linkingTo={null}
						/>
						{withText.length === 1 && (
							<Toggle
								inline
								checked={keepText}
								onChange={setKeepText}
								label="Use its popup text as the text of the page"
							/>
						)}
						{!moving && <PopupWarning features={withText} />}
					</>
				)}
				{showing === "layer" && (
					<LayerPicker value={layer} onChange={setLayer} linkingTo={null} />
				)}
				{showing === "player" && (
					<div class="field flow">
						<span class="label">Player</span>
						<PlayerPicker value={player} onChange={setPlayer} />
					</div>
				)}
				{showing !== "none" && target === null && (
					<p class="muted">
						{showing === "features"
							? "Choose the features it shows on."
							: showing === "layer"
								? "Choose the layer it is about."
								: "Choose the player it is about."}
					</p>
				)}
			</form>
		</Modal>
	);
}

type LinkTab = "feature" | "layer" | "player";

const LINK_TABS: { id: LinkTab; label: string; about: string }[] = [
	{
		id: "feature",
		label: "Feature",
		about:
			"The feature's popup shows this page instead of its own text. Its summary and a Read button are shown there.",
	},
	{
		id: "layer",
		label: "Layer",
		about: "The layer's settings link to this page.",
	},
	{
		id: "player",
		label: "Player",
		about: "The player's page shows this page at the top.",
	},
];

/**
 * "Link to the map…": the features, layer or player that show this page, and the section of it
 * they link to. A feature's popup text is replaced by the page, so that is said first.
 */
function LinkDialog(props: {
	page: Pick<WikiPage, "slug" | "title">;
	onClose: () => void;
}) {
	const { page } = props;
	const [tab, setTab] = useState<LinkTab>("feature");
	const [features, setFeatures] = useState<DirectiveFeature[]>([]);
	const [layer, setLayer] = useState<LayerChoice | null>(null);
	const [player, setPlayer] = useState<Player | null>(null);
	const [section, setSection] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [problems, setProblems] = useState<string[]>([]);
	const body = useAsync(
		(signal) => fetchPage(page.slug, signal).then((p) => p.body),
		[page.slug],
	);
	const sections = body.data === null ? [] : parseBody(body.data).sections;
	const withText = features.filter(hasPopupText);

	const target: MapTarget | null =
		tab === "feature"
			? features.length > 0
				? { kind: "features", features }
				: null
			: tab === "layer"
				? layer
					? { kind: "layer", id: layer.id, name: layer.name }
					: null
				: player
					? { kind: "player", player }
					: null;

	const link = async () => {
		if (!target) return;
		setBusy(true);
		setProblems([]);
		const failed = await linkMapTarget(target, {
			slug: page.slug,
			title: page.title,
			section,
		});
		setBusy(false);
		if (failed.length > 0) {
			setProblems(failed);
			return;
		}
		showNotice(`Linked “${page.title}” to ${targetLabel(target)}.`);
		props.onClose();
	};

	const about = LINK_TABS.find((t) => t.id === tab)?.about;

	return (
		<Modal
			title="Link to the map"
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						disabled={!target || busy}
						onClick={() => void link()}
					>
						{busy ? "Linking…" : "Link"}
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<div class="block-builder">
				<p>
					Choose what on the map shows <strong>{page.title}</strong>.
				</p>
				<Tabs
					label="What to link"
					tabs={LINK_TABS.map((t) => ({ id: t.id, label: t.label }))}
					value={tab}
					onChange={setTab}
				/>
				<p class="muted">{about}</p>
				{tab === "feature" && (
					<>
						<FeaturePicker
							value={features}
							onChange={setFeatures}
							linkingTo={page.slug}
						/>
						<PopupWarning features={withText} />
					</>
				)}
				{tab === "layer" && (
					<LayerPicker
						value={layer}
						onChange={setLayer}
						linkingTo={page.slug}
					/>
				)}
				{tab === "player" && (
					<div class="field flow">
						<span class="label">Player</span>
						<PlayerPicker value={player} onChange={setPlayer} />
					</div>
				)}
				{sections.length > 0 && (
					<Field
						label="Section"
						hint="Optional. Links to this heading; without one, to the whole page."
					>
						<select
							value={section ?? ""}
							onChange={(e) => setSection(e.currentTarget.value || null)}
						>
							<option value="">Whole page</option>
							{sectionChoices(sections, section).map((c) => (
								<option key={c.anchor} value={c.anchor}>
									{c.label}
								</option>
							))}
						</select>
					</Field>
				)}
				{problems.length > 0 && (
					<p class="error-text" role="alert">
						{problems.join(" ")}
					</p>
				)}
			</div>
		</Modal>
	);
}
