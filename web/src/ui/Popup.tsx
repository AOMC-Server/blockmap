import { PopupText } from "@aomc-server/block-ui";
import { curveOf, resolveStyle } from "@blockmap/shared/featureStyle";
import type { PageLinkView } from "@blockmap/shared/pageLinks";
import { copyText } from "../clipboard";
import { mapView } from "../controller";
import { featureStats, featureTitle, TYPE_LABEL } from "../featureInfo";
import { passesFilter } from "../filter";
import { deleteFeature } from "../layers";
import { openWikiPage } from "../pageOpen";
import { featureMapUrl, playerPageUrl } from "../players";
import {
	canEditMap,
	dimSlug,
	editor,
	embed,
	layerOfFeature,
	layersData,
	popup,
	view,
} from "../state";
import { dyeScope } from "../theme";
import { measureFrom } from "../tools/measure";
import { formatBlocks } from "../tools/measureMath";
import type { MarkupContext } from "../wiki/context";
import { createPageForFeature } from "../wiki/featurePage";
import { MarkupInline } from "../wiki/Markup";
import { followMapLink } from "../wiki/mapLinks";
import { pageHref } from "../wiki/route";
import { featureHistoryFor } from "./FeatureHistory";
import { Banner } from "./icons";
import { PlayerHead, PlayerLink } from "./PlayerHead";
import { copyWaypoint } from "./shareCommon";

const PAGE_CONTEXT: MarkupContext = { onInternalLink: followMapLink };

/**
 * A linked feature's text: the summary of its page (or of the section it names). The page is
 * opened by the one wiki action in the footer (`ReadPage`).
 */
function PagePreview(props: { page: PageLinkView }) {
	const { page } = props;
	if (page.deleted)
		return (
			<p class="popup-page-deleted">
				The linked page was deleted. <a href={pageHref(page.slug)}>Open it</a>
			</p>
		);
	if (page.summary.trim() === "") return null;
	return (
		<div class="popup-page">
			<p class="popup-page-summary">
				<MarkupInline markdown={page.summary} context={PAGE_CONTEXT} />
			</p>
		</div>
	);
}

/**
 * Opens a linked page beside the map: "Read more" when the page has the feature's name, else
 * "Read “Page title”" with a long title cut short by an ellipsis.
 */
function ReadPage(props: { page: PageLinkView; name: string }) {
	const { page } = props;
	const sameName =
		page.title.trim().toLowerCase() === props.name.trim().toLowerCase();
	return (
		<button
			type="button"
			class="btn small primary popup-wiki"
			title={`Open “${page.title}” beside the map`}
			onClick={() => openWikiPage(page.slug, page.section, true)}
		>
			{sameName ? (
				"Read more"
			) : (
				<>
					Read “<span class="popup-wiki-title">{page.title}</span>”
				</>
			)}
		</button>
	);
}

/** DOM popup for the clicked feature, anchored to the map position and following pans and zooms. */
export function Popup() {
	const p = popup.value;
	const mv = mapView.value;
	view.value; // re-render when the camera moves
	if (!p || !mv) return null;

	const listing = layerOfFeature(p.featureId, p.layerId);
	const feature = listing?.features.find((f) => f.id === p.featureId);
	if (!listing || !feature) return null;
	const home = layersData.value.find((l) => l.id === p.layerId);
	const layer = home ?? listing;
	const alsoIn = feature.alsoIn
		.map((id) => layersData.value.find((l) => l.id === id)?.name)
		.filter((n): n is string => !!n);

	const at = mv.blockToScreen(p.x, p.z);
	const size = mv.getSize();
	const left = Math.min(Math.max(at.x, 150), size.width - 150);
	// Above the feature, unless there is too little room there for a full popup (about 430 px
	// with a page's text); then below it, if that has more room. The popup never runs off the map.
	const anchor = feature.type === "pin" ? 34 : 12;
	const roomAbove = at.y - anchor - 70;
	// The hotbar takes the bottom of the map.
	const roomBelow = size.height - (at.y + 14) - 12 - 80;
	const placeBelow = at.y < 190 || (roomAbove < 430 && roomBelow > roomAbove);
	const top = placeBelow ? at.y + 14 : at.y - anchor;
	const room = Math.max(placeBelow ? roomBelow : roomAbove, 120);
	const dye = feature.color ?? layer.color;
	const editable = !!home && home.canEdit && canEditMap.value;
	const page = feature.page;
	const spot = p.at;
	const soleBuilderIsOwner =
		!!feature.owner &&
		feature.builders.length === 1 &&
		feature.builders[0]?.id === feature.owner.id;
	const stats = featureStats(
		feature,
		curveOf(
			resolveStyle(feature.style, feature.type === "polygon", layer.style),
		),
	);

	return (
		<div class="palette-scope" {...dyeScope(dye)}>
			<div
				class={`popup ${placeBelow ? "below" : ""}`}
				style={{
					left: `${left}px`,
					top: `${top}px`,
					"--popup-room": `${room}px`,
				}}
				role="dialog"
				aria-label={featureTitle(feature)}
			>
				<div class="popup-header">
					<button
						type="button"
						class="btn small close popup-close"
						aria-label="Close"
						onClick={() => (popup.value = null)}
					>
						×
					</button>
					<h3 class={`dye-${dye}`}>
						<Banner dye={dye} />
						<span>{featureTitle(feature)}</span>
					</h3>
				</div>
				<div class="popup-content">
					<div class="popup-meta">
						<span class="popup-kind">
							{TYPE_LABEL[feature.type]} · {home ? home.name : "another layer"}
							{alsoIn.length > 0 && ` · also in ${alsoIn.join(", ")}`}
						</span>
						<button
							type="button"
							class="plain popup-coords"
							title="Copy coordinates (x, z)"
							onClick={() =>
								void copyText(
									`${spot.x}, ${spot.z}`,
									`Copied ${spot.x}, ${spot.z}`,
								)
							}
						>
							{spot.x}, {spot.z}
						</button>
					</div>
					{!passesFilter(feature) && (
						<p class="popup-note">Hidden by your filter</p>
					)}
					{(feature.owner || feature.builders.length > 0) && (
						<div class="popup-players">
							{feature.owner && (
								<span class="popup-owner">
									{soleBuilderIsOwner ? "Owned/built by" : "Owned by"}{" "}
									<PlayerLink player={feature.owner} newTab={embed.value} />
								</span>
							)}
							{feature.builders.length > 0 && !soleBuilderIsOwner && (
								<span class="popup-builders">
									Built by
									{feature.builders.map((b) => (
										<a
											key={b.id}
											class="popup-builder"
											href={playerPageUrl(b)}
											target={embed.value ? "_blank" : undefined}
											rel={embed.value ? "noopener" : undefined}
										>
											<PlayerHead player={b} size={20} />
										</a>
									))}
								</span>
							)}
						</div>
					)}
					{(stats.length !== undefined || stats.area !== undefined) && (
						<p class="popup-stats">
							{stats.length !== undefined && (
								<span>Length: {formatBlocks(stats.length)} blocks</span>
							)}
							{stats.perimeter !== undefined && (
								<span>Perimeter: {formatBlocks(stats.perimeter)} blocks</span>
							)}
							{stats.area !== undefined && (
								<span>Area: {formatBlocks(stats.area)} blocks²</span>
							)}
						</p>
					)}
					{page ? (
						<PagePreview page={page} />
					) : (
						feature.popup && <PopupText text={feature.popup} />
					)}
					<div class="popup-footer">
						{page && !page.deleted && (
							<div class="popup-actions">
								<ReadPage page={page} name={feature.name} />
							</div>
						)}
						{editable && !page && (
							<div class="popup-actions">
								<button
									type="button"
									class="btn small popup-wiki"
									title="Make a wiki page from this feature's text, and link the feature to it"
									onClick={() =>
										void createPageForFeature(feature.id, feature.name)
									}
								>
									Create wiki page
								</button>
							</div>
						)}
						<div class="popup-actions">
							<button
								type="button"
								class="btn small"
								title="Copy a link that opens the map at this feature"
								onClick={() => {
									const dim = dimSlug.value;
									if (!dim) return;
									const url = featureMapUrl({
										id: feature.id,
										dimension: dim,
										center: [spot.x, spot.z],
									});
									void copyText(`${location.origin}${url}`, "Link copied");
								}}
							>
								Copy link
							</button>
							<button
								type="button"
								class="btn small"
								title="Copy as a Xaero's Minimap waypoint to paste in Minecraft chat"
								onClick={() =>
									copyWaypoint({ name: feature.name, ...spot, color: dye })
								}
							>
								Copy waypoint
							</button>
							{!embed.value && (
								<button
									type="button"
									class="btn small"
									title="Measure from here"
									onClick={() => {
										popup.value = null;
										measureFrom(spot);
									}}
								>
									Measure
								</button>
							)}
						</div>
						<div class="popup-actions">
							{editable && (
								<button
									type="button"
									class="btn small"
									onClick={() => {
										popup.value = null;
										editor.value = {
											mode: "edit",
											layerId: layer.id,
											featureId: feature.id,
										};
									}}
								>
									Edit
								</button>
							)}
							<button
								type="button"
								class="btn small"
								onClick={() => {
									featureHistoryFor.value = {
										featureId: feature.id,
										title: featureTitle(feature),
									};
								}}
							>
								History
							</button>
							{editable && (
								<button
									type="button"
									class="btn small danger"
									onClick={async () => {
										if (!confirm(`Delete "${featureTitle(feature)}"?`)) return;
										popup.value = null;
										await deleteFeature(feature.id);
									}}
								>
									Delete
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
