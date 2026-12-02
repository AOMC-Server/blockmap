import {
	type ParsedBody,
	parseBody,
	type Section,
} from "@blockmap/shared/wiki";
import type { WikiPage } from "@blockmap/shared/wikiApi";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import type { MarkupContext } from "./context";
import { useDirectiveLoader } from "./dataDirectives";
import { Infobox } from "./Infobox";
import type { OnMap } from "./linked";
import type { Nodes } from "./mdast";
import { isModifiedClick } from "./navigation";
import {
	createState,
	Footnotes,
	type RenderState,
	renderNodes,
} from "./render";
import { goto, scrollToHash, wikiLocation } from "./router";
import { usePageExistence } from "./usePageExistence";

/** Every page a body, or one of its property values, links to. */
function linkSlugs(parsed: ParsedBody): string[] {
	return [
		// A player named by UUID needs no lookup.
		...parsed.links.filter((l) => !l.uuid).map((l) => l.slug),
		...Object.values(parsed.properties).flatMap((v) =>
			parseBody(v)
				.links.filter((l) => !l.uuid)
				.map((l) => l.slug),
		),
	];
}

/** From this many headings on, a page has a contents box after its lead. */
const CONTENTS_FROM = 3;

/**
 * A page's text as the reader sees it: the infobox, the lead, the contents (for a page with
 * headings), and the rest. In the editor's preview, unknown directives are flagged.
 */
export function Content(props: {
	body: string;
	/** `parseBody(body)`, when the caller has it already. */
	parsed?: ParsedBody;
	/** The live page the text belongs to: it gets the "On the map" part. Left out for an old revision or the preview. */
	page?: WikiPage;
	/** What the map has of the page, from `useOnMap`. */
	onMap?: OnMap;
	/** The side panel's version: the infobox is full width, and the map line leads it. */
	compact?: boolean;
	mapLine?: ComponentChildren;
	editor?: boolean;
	/** Leads the infobox (a player's card). */
	infoboxLead?: ComponentChildren;
	/** Shown instead of the text when the page has none. */
	empty?: ComponentChildren;
	/** Follows the text, beside the infobox while it lasts (a player's builds). */
	after?: ComponentChildren;
	/** Takes over clicks on links (see MarkupContext.onInternalLink); the wiki itself follows them. */
	onInternalLink?: MarkupContext["onInternalLink"];
	/** In the editor's preview: an "Edit table" button above each table block. */
	onEditTable?: MarkupContext["onEditTable"];
	/** See MarkupContext.markSource. */
	markSource?: boolean;
}) {
	const {
		body,
		page,
		onMap,
		compact = false,
		mapLine,
		editor = false,
		onInternalLink,
		infoboxLead,
		empty,
		after,
		onEditTable,
		markSource,
	} = props;
	const given = props.parsed;
	const parsed = useMemo(() => given ?? parseBody(body), [given, body]);
	const slugs = useMemo(() => linkSlugs(parsed), [parsed]);
	const pageExists = usePageExistence(slugs);
	const loadDirective = useDirectiveLoader();
	const context = useMemo<MarkupContext>(
		() => ({
			pageExists,
			editorMode: editor,
			onInternalLink,
			loadDirective,
			onEditTable,
			markSource,
		}),
		[
			pageExists,
			editor,
			onInternalLink,
			loadDirective,
			onEditTable,
			markSource,
		],
	);
	const state = useMemo(
		() => createState(parsed.tree, context),
		[parsed, context],
	);
	const nodes = parsed.tree.children;
	const firstHeading = nodes.findIndex((n) => n.type === "heading");
	// The lead: the text before the first heading (or, with none, the first block). On a narrow
	// column the infobox follows it, so the page starts with words rather than a box.
	const leadEnd = firstHeading < 0 ? Math.min(1, nodes.length) : firstHeading;
	const lead = nodes.slice(0, leadEnd);
	const rest = nodes.slice(leadEnd);
	const contents = parsed.sections.length >= CONTENTS_FROM;

	return (
		<div class="wiki-article">
			<div class="wiki-article-flow">
				<Infobox
					page={page ?? null}
					properties={parsed.properties}
					sections={parsed.sections}
					onMap={page && onMap ? onMap : null}
					compact={compact}
					mapLine={mapLine}
					lead={infoboxLead}
					context={context}
				/>
				{lead.length > 0 && (
					<Body
						nodes={lead}
						state={state}
						class="wiki-lead"
						footnotes={rest.length === 0}
					/>
				)}
				{contents && (
					<Contents
						sections={parsed.sections}
						onInternalLink={onInternalLink}
					/>
				)}
				{rest.length > 0 && <Body nodes={rest} state={state} footnotes />}
				{nodes.length === 0 && empty && (
					<div class="wiki-markup wiki-body wiki-lead wiki-empty">{empty}</div>
				)}
				{after}
			</div>
		</div>
	);
}

/** Some of a page's top-level blocks, as text. The footnotes follow the last of them. */
function Body(props: {
	nodes: readonly Nodes[];
	state: RenderState;
	footnotes?: boolean;
	class?: string;
}) {
	const { state } = props;
	return (
		<div class={`wiki-markup wiki-body${props.class ? ` ${props.class}` : ""}`}>
			{renderNodes(props.nodes, state)}
			{props.footnotes && <Footnotes state={state} />}
		</div>
	);
}

/** The sections of a page, linked. Shown from three headings on. */
function Contents(props: {
	sections: Section[];
	onInternalLink?: MarkupContext["onInternalLink"];
}) {
	return (
		<nav class="wiki-toc" aria-label="Contents">
			<p class="wiki-toc-title">Contents</p>
			<ol>
				{props.sections.map((s, i) => (
					<li key={`${s.anchor}-${i}`} class={`wiki-toc-${s.depth}`}>
						<a
							href={`#${encodeURIComponent(s.anchor)}`}
							onClick={(e) => {
								if (isModifiedClick(e)) return;
								e.preventDefault();
								const handled = props.onInternalLink?.(
									{ kind: "wiki", slug: "", section: s.anchor },
									e,
									{ missing: false },
								);
								if (handled) return;
								const { pathname, search } = wikiLocation.value;
								const hash = `#${encodeURIComponent(s.anchor)}`;
								goto(`${pathname}${search}${hash}`);
								scrollToHash(hash);
							}}
						>
							{s.title}
						</a>
					</li>
				))}
			</ol>
		</nav>
	);
}
