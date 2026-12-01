import type { WikiEvent } from "@blockmap/shared/wikiApi";
import { signal } from "@preact/signals";
import { subscribe } from "../events";
import { pageExistence } from "./usePageExistence";

/** Counts the wiki changes seen. Views that show wiki data read it, and load again when it moves. */
export const wikiTick = signal(0);

/** Loads the wiki's data again (after this client changed something too). */
export function reloadWiki() {
	pageExistence.invalidate();
	wikiTick.value++;
}

/**
 * Follows the `wiki` topic: any change reloads what the wiki shows and forgets which links are
 * known to exist. The snapshot the stream sends first is news only if it is not the revision
 * already seen. Returns the function that stops following.
 */
export function subscribeWiki(): () => void {
	let seen: number | null | undefined;
	return subscribe("wiki", {
		onEvent: (event: WikiEvent, { snapshot }) => {
			const previous = seen;
			seen = event.revisionId ?? seen ?? null;
			if (snapshot && (previous === undefined || previous === event.revisionId))
				return;
			reloadWiki();
		},
		poll: () => reloadWiki(),
		pollMs: 30_000,
	});
}
