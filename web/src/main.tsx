import "@aomc-server/block-ui/css";
import {
	initToggleDrag,
	installFontScale,
	Toasts,
} from "@aomc-server/block-ui";
import {
	applyAppearance,
	prefersLight,
	resolveMode,
} from "@aomc-server/block-ui/theme";
import { effect } from "@preact/signals";
import { render } from "preact";
import { mapView, moveToMapUrl } from "./controller";
import { mapHooks, type Screen, screenOf, startRouter, where } from "./router";
import { settings } from "./settings";
import { currentDimensionTheme, currentMap, dimSlug, mapAway } from "./state";
import { savePalette } from "./theme";
import { App } from "./ui/App";
import { FilesPage } from "./ui/FilesPage";
import { InvitePage, inviteTokenFromPath } from "./ui/InvitePage";
import { ManagePage } from "./ui/ManagePage";
import { PlayersPage } from "./ui/PlayersPage";
import { PrivacyPage } from "./ui/PrivacyPage";
import { SettingsPage } from "./ui/SettingsPage";
import { StatsPage } from "./ui/StatsPage";
import { WikiApp } from "./wiki/WikiApp";
import "./styles.css";

initToggleDrag();
// Browser zoom changes the pixel ratio, so keep the pixel font of the headings crisp as it changes.
installFontScale();

const inviteToken = inviteTokenFromPath(location.pathname);
const onFiles = (pathname: string) => {
	const path = pathname.replace(/\/+$/, "");
	return path === "/files" || path.startsWith("/files/");
};

/** What the address shows. An address that is nothing else shows the map, as it always has. */
const screenNow = (): Screen | "invite" | "files" => {
	const pathname = where.value.pathname;
	if (inviteToken) return "invite";
	if (onFiles(pathname)) return "files";
	return screenOf(pathname) ?? "map";
};

/** The map starts when it is first shown, and from then on stays: other screens open over it. */
let mapStarted = false;

effect(() => {
	mapAway.value = screenNow() !== "map";
});

effect(() => {
	const onMap = screenNow() === "map";
	const s = settings.value;
	const dim = onMap ? dimSlug.value : null;
	// Only the map follows a dimension; the other pages use the overworld colours.
	const palette =
		dim && s.dimensionColours ? currentDimensionTheme.value : "overworld";
	applyAppearance({
		mode: resolveMode(s.mode, prefersLight.value),
		palette,
		style: s.style,
	});
	if (dim && currentMap.value) savePalette({ dim, palette });
});

// Same titles as the server's (html.ts): the map page is "Name: Dimension", other pages the name.
// Follows a rename by an owner and the dimension being viewed. The wiki sets its own titles.
effect(() => {
	const screen = screenNow();
	const detail = currentMap.value;
	const name = detail?.map.name.trim();
	if (!detail || !name || screen === "wiki") return;
	const dim =
		screen === "map"
			? detail.dimensions.find((d) => d.slug === dimSlug.value)
			: undefined;
	const title = dim ? `${name}: ${dim.name}` : name;
	if (document.title !== title) document.title = title;
});

mapHooks.alive = () => mapView.value !== null;
mapHooks.move = moveToMapUrl;
startRouter();

/** The screen over the map, or nothing when the map is what is shown. */
function Over(props: { screen: Screen | "invite" | "files" }) {
	switch (props.screen) {
		case "invite":
			return inviteToken ? <InvitePage token={inviteToken} /> : null;
		case "settings":
			return <SettingsPage />;
		case "manage":
			return <ManagePage />;
		case "stats":
			return <StatsPage />;
		case "players":
			return <PlayersPage />;
		case "privacy":
			return <PrivacyPage />;
		case "files":
			return <FilesPage />;
		case "wiki":
			return <WikiApp />;
		case "map":
			return null;
	}
}

function Root() {
	const screen = screenNow();
	if (screen === "map") mapStarted = true;
	// The wiki is one screen whatever page of it is shown, so moving within it keeps its state.
	return (
		<>
			{mapStarted && <App />}
			{screen !== "map" && <Over key={screen} screen={screen} />}
			<Toasts />
		</>
	);
}

render(<Root />, document.getElementById("app") as HTMLElement);
