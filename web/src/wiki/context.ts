import type { ComponentChildren } from "preact";
import type { InternalLinkTarget } from "./links";
import type { Nodes } from "./mdast";

/** What the renderer knows about an internal link when it is clicked. */
export type InternalLinkInfo = {
	/** A wiki link to a page known not to exist: clicking should offer to create it. */
	missing: boolean;
};

/**
 * What the surroundings provide to rendered markup. Everything is optional: without a context
 * markup renders as a read-only page with every wiki link treated as existing.
 */
export type MarkupContext = {
	/** Whether a page exists: `undefined` while not known (shown as an existing page). Slugs are as in `ParsedBody.links`. */
	pageExists?: (slug: string) => boolean | undefined;
	/**
	 * Called when an internal link (wiki, map, app) is clicked without modifier keys. Return true
	 * after handling it (the click's default is prevented); otherwise the app navigates to it.
	 */
	onInternalLink?: (
		target: InternalLinkTarget,
		event: MouseEvent,
		info: InternalLinkInfo,
	) => boolean | undefined;
	/** Editors see warnings, such as unknown directives. */
	editorMode?: boolean;
	/**
	 * Data for the directives that show map or page data (`map`, `features`, `pages`). `signal` aborts
	 * the request once nothing wants its answer any more. Without it, directives ask the server directly.
	 */
	loadDirective?: (
		name: string,
		attributes: Record<string, string>,
		signal?: AbortSignal,
	) => Promise<unknown>;
	/** The address of this application, to tell its own links from others. Defaults to `location.origin`. */
	origin?: string;
	/** Prefixed to the ids of footnotes, so several rendered texts on one page don't clash. Headings keep their anchors. */
	idPrefix?: string;
	/** Show single line breaks in a paragraph as breaks, as feature popup text always did. */
	preserveLineBreaks?: boolean;
	/** In the editor's preview: opens the table editor for the `table` block that starts at this offset of the text. */
	onEditTable?: (offset: number) => void;
	/** In the editor's preview: blocks and table rows say where they start in the text (`data-src`), for the preview to follow the text. */
	markSource?: boolean;
};

/**
 * The shape of the hook that finds out which pages exist, for whoever fetches that: give it the
 * slugs a body links to (`parseBody(…).links`), get back a `pageExists` for the context.
 */
export type UsePageExistence = (
	slugs: readonly string[],
) => NonNullable<MarkupContext["pageExists"]>;

/** What a directive renderer is given: the context plus ways to render the directive's own content. */
export type DirectiveContext = MarkupContext & {
	/** Renders the children of a node (blocks or inline content, as they are). */
	renderChildren: (node: { children: readonly Nodes[] }) => ComponentChildren;
	/** Renders mdast nodes. */
	renderNodes: (nodes: readonly Nodes[]) => ComponentChildren;
};
