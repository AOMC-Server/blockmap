/** What the editor completes as one types: a `[[` page link, or a directive name after `:`, `::` or `:::`. Pure. */
import type { DirectiveDefinition, DirectiveForm } from "./registry";

export type Trigger =
	| { kind: "link"; query: string; start: number; end: number }
	| {
			kind: "directive";
			query: string;
			/** 1: `:name[]`, 2: `::name`, 3: `:::name`. */
			colons: 1 | 2 | 3;
			start: number;
			end: number;
	  };

const LINK = /\[\[([^[\]|#\n]{0,200})$/;
const DIRECTIVE = /(^|[^\w:])(:{1,3})([a-zA-Z][\w-]{0,40})$/;

/** What is being typed before the caret, if it is a link or directive name. */
export function findTrigger(text: string, caret: number): Trigger | null {
	const before = text.slice(0, caret);
	const link = LINK.exec(before);
	if (link) {
		return {
			kind: "link",
			query: link[1] ?? "",
			start: caret - link[0].length,
			end: caret,
		};
	}
	const dir = DIRECTIVE.exec(before);
	if (dir) {
		const colons = (dir[2] ?? ":").length as 1 | 2 | 3;
		const name = dir[3] ?? "";
		return {
			kind: "directive",
			query: name,
			colons,
			start: caret - colons - name.length,
			end: caret,
		};
	}
	return null;
}

export type Edit = { text: string; caret: number };

/** Replaces the typed `[[query` with the link `[[Title]]`; the caret goes after it. */
export function applyLink(text: string, trigger: Trigger, title: string): Edit {
	const insert = `[[${title}]]`;
	return {
		text: text.slice(0, trigger.start) + insert + text.slice(trigger.end),
		caret: trigger.start + insert.length,
	};
}

const FORM_OF: Record<1 | 2 | 3, DirectiveForm> = {
	1: "text",
	2: "leaf",
	3: "container",
};

/**
 * Replaces the typed directive name with the directive in the form the colons ask for. The caret
 * goes where its content goes: inside `[]`, or on the blank line of a container.
 */
export function applyDirective(
	text: string,
	trigger: Trigger & { kind: "directive" },
	name: string,
): Edit {
	const colons = ":".repeat(trigger.colons);
	const insert =
		trigger.colons === 1
			? `:${name}[]`
			: trigger.colons === 2
				? `::${name}`
				: `:::${name}\n\n:::`;
	const caretOffset =
		trigger.colons === 1
			? name.length + 2
			: trigger.colons === 2
				? insert.length
				: colons.length + name.length + 1;
	return {
		text: text.slice(0, trigger.start) + insert + text.slice(trigger.end),
		caret: trigger.start + caretOffset,
	};
}

/** Directives whose name starts with `query` and that take the form the colons ask for. */
export function matchDirectives(
	defs: readonly DirectiveDefinition[],
	query: string,
	colons: 1 | 2 | 3,
): DirectiveDefinition[] {
	const form = FORM_OF[colons];
	const q = query.toLowerCase();
	return defs
		.filter((d) => d.forms.includes(form) && d.name.toLowerCase().startsWith(q))
		.sort((a, b) => a.name.localeCompare(b.name));
}
