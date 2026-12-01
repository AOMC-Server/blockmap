import { useEffect, useRef } from "preact/hooks";
import { boot } from "../controller";
import { pageOpen } from "../pageOpen";
import {
	activeTool,
	editor,
	embed,
	interfaceHidden,
	loadError,
	mapAway,
	sidePanel,
} from "../state";
import { uploadOpen } from "../upload";
import { PagePanel } from "../wiki/PagePanel";
import { Banners } from "./Banners";
import { ContextMenu } from "./ContextMenu";
import { DeleteUploadDialog, deleteUploadFor } from "./DeleteUploadDialog";
import { FeatureEditor } from "./FeatureEditor";
import { FeatureHistory, featureHistoryFor } from "./FeatureHistory";
import { FilterPanel } from "./FilterPanel";
import { HistoryPanel } from "./HistoryPanel";
import { Hotbar } from "./Hotbar";
import { LayerPanel } from "./LayerPanel";
import { LayerSharing, layerSharingFor } from "./LayerSharing";
import { MeasureCard } from "./MeasureCard";
import { Popup } from "./Popup";
import { QueueDialog, queueOpen } from "./QueuedJobs";
import { ShareDialog, shareOpen } from "./ShareDialog";
import { CenterCrosshair, StatusBar } from "./StatusBar";
import { Toolbar } from "./Toolbar";
import { Tooltip } from "./Tooltip";
import { UploadDialog } from "./UploadDialog";

function SidePanel() {
	const target = editor.value;
	if (target) {
		const key =
			target.mode === "edit"
				? `edit-${target.layerId}-${target.featureId}`
				: `create-${target.layerId}-${target.at?.join(",") ?? ""}`;
		return <FeatureEditor key={key} />;
	}
	if (pageOpen.value) return <PagePanel />;
	switch (sidePanel.value) {
		case "layers":
			return <LayerPanel />;
		case "filter":
			return <FilterPanel />;
		case "history":
			return <HistoryPanel />;
		default:
			return null;
	}
}

export function App() {
	const host = useRef<HTMLDivElement>(null);
	const away = mapAway.value;

	useEffect(() => {
		if (host.current)
			boot(host.current).catch(() => {
				loadError.value = "Failed to initialize the map.";
			});
	}, []);

	const panelOpen =
		editor.value !== null ||
		sidePanel.value !== null ||
		pageOpen.value !== null;
	return (
		<div
			aria-hidden={away}
			class={`app ${away ? "away" : ""} ${embed.value ? "embed" : ""} ${panelOpen ? "panel-open" : ""} ${activeTool.value === "measure" ? "measuring" : ""} ${interfaceHidden.value ? "ui-hidden" : ""}`}
		>
			<div class="map-host" ref={host} />
			{loadError.value && (
				<div class="load-error">
					<h2>Couldn't load the map</h2>
					<p>{loadError.value}</p>
					<button type="button" class="btn" onClick={() => location.reload()}>
						Retry
					</button>
				</div>
			)}
			<Popup />
			{!embed.value && (
				<>
					<Toolbar />
					<SidePanel />
					<ContextMenu />
					<MeasureCard />
					<Banners />
					<StatusBar />
					<CenterCrosshair />
					<Hotbar />
					<Tooltip />
					{uploadOpen.value && <UploadDialog />}
					{shareOpen.value && <ShareDialog />}
					{queueOpen.value && <QueueDialog />}
					{featureHistoryFor.value && <FeatureHistory />}
					{layerSharingFor.value && <LayerSharing />}
					{deleteUploadFor.value && <DeleteUploadDialog />}
				</>
			)}
		</div>
	);
}
