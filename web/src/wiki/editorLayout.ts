import { signal } from "@preact/signals";
import { browserStore } from "./draft";

const KEY = "blockmap.wiki.editorFullWidth";

/** Whether the editor uses the whole width of the window, not a column of about 1300px. */
export const editorFullWidth = signal(browserStore()?.getItem(KEY) === "1");

export function setEditorFullWidth(on: boolean) {
	editorFullWidth.value = on;
	try {
		browserStore()?.setItem(KEY, on ? "1" : "0");
	} catch {
		// Not remembered; it still applies now.
	}
}
