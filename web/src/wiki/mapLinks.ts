import { VIEWER_PATH } from "@blockmap/shared/legacyLink";
import { moveToMapUrl } from "../controller";
import { openWikiPage } from "../pageOpen";
import type { InternalLinkInfo } from "./context";
import type { InternalLinkTarget } from "./links";
import { navigate } from "./navigation";
import { pageHref } from "./route";

/**
 * Follows an internal link from the wiki page beside the map, or from a feature's popup (§6.4):
 * a page opens in the side panel, a map address moves the map and keeps the panel, and a missing
 * page opens its editor. Other links are left to the browser (returns false). True when handled.
 */
export function followMapLink(
	target: InternalLinkTarget,
	_event: MouseEvent,
	info: InternalLinkInfo,
): boolean {
	switch (target.kind) {
		case "wiki":
			if (target.slug === "") {
				scrollToSection(target.section);
				return true;
			}
			if (info.missing) {
				navigate(pageHref(target.slug, "edit"));
				return true;
			}
			openWikiPage(target.slug, target.section);
			return true;
		case "map":
			openMapLink(target.url);
			return true;
		case "app":
			return false;
	}
}

/** Scrolls to a heading (or footnote) of the page that is on screen. */
export function scrollToSection(section: string | null) {
	if (!section) return;
	document.getElementById(section)?.scrollIntoView({ block: "start" });
}

/**
 * A short link (`/s/<code>`) redirects to the view it saves: the redirect is followed, and the
 * view it lands on is moved to. Anything that does not redirect to the map is opened as a link.
 */
function openMapLink(url: string) {
	if (!url.startsWith("/s/")) {
		moveToMapUrl(url);
		return;
	}
	void (async () => {
		try {
			const res = await fetch(url);
			if (res.ok && res.redirected) {
				const landed = new URL(res.url);
				if (landed.pathname === VIEWER_PATH || landed.pathname === "/") {
					moveToMapUrl(landed.href);
					return;
				}
			}
		} catch {}
		navigate(url);
	})();
}
