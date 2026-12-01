/**
 * Puts a text transform's result into the editor's textarea. The change goes through the browser's
 * own editing (`execCommand`), so that Undo takes it back and the text field keeps its history. Where
 * that is not possible the text is set and an input event tells the editor.
 */
import { diffEdit, type Sel } from "./toolbar";

export function applyToSource(el: HTMLTextAreaElement, next: Sel) {
	el.focus();
	const edit = diffEdit(el.value, next.text);
	if (edit) {
		el.setSelectionRange(edit.from, edit.to);
		const done =
			edit.insert === ""
				? document.execCommand("delete")
				: document.execCommand("insertText", false, edit.insert);
		if (!done || el.value !== next.text) {
			el.value = next.text;
			el.dispatchEvent(new Event("input", { bubbles: true }));
		}
	}
	el.setSelectionRange(next.start, next.end);
}

/** The text and selection of a textarea. */
export function selectionOf(el: HTMLTextAreaElement): Sel {
	return {
		text: el.value,
		start: el.selectionStart,
		end: el.selectionEnd,
	};
}
