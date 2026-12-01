import {
	type ParsedBody,
	parseBody,
	propertyValues,
	type Section,
} from "@blockmap/shared/wiki";
import { Fragment } from "preact";
import { useMemo } from "preact/hooks";
import type { MarkupContext } from "./context";
import { useDirectiveLoader } from "./dataDirectives";
import { WikiLink } from "./Frame";
import { WikiLinkedBox } from "./LinkedBox";
import { libraryImageSrc } from "./links";
import { Markup, MarkupInline } from "./Markup";
import { isModifiedClick } from "./navigation";
import { specialHref } from "./route";
import { goto, scrollToHash, wikiLocation } from "./router";
import { usePageExistence } from "./usePageExistence";

/** Every page a body, or one of its property values, links to. */
function linkSlugs(parsed: ParsedBody): string[] {
	return [
		...parsed.links.map((l) => l.slug),
		...Object.values(parsed.properties).flatMap((v) =>
			parseBody(v).links.map((l) => l.slug),
		),
	];
}

/**
 * `image`: the picture of the page, when it is a picture of the file library. It may be written
 * as an image (`![alt](/files/…)`) or as the path itself.
 */
function pictureOf(
	value: string | undefined,
): { src: string; alt: string } | null {
	if (!value) return null;
	const img = parseBody(value)
		.tree.children.flatMap((n) => (n.type === "paragraph" ? n.children : []))
		.find((n) => n.type === "image");
	const url = img?.type === "image" ? img.url : value.trim();
	const src = libraryImageSrc(url, location.origin);
	if (src === null) return null;
	return { src, alt: img?.type === "image" ? (img.alt ?? "") : "" };
}

function TagLinks(props: { value: string }) {
	return (
		<>
			{propertyValues(props.value).map((tag, i) => (
				<Fragment key={`${i}:${tag}`}>
					{i > 0 && ", "}
					<WikiLink href={specialHref("Tags", { tag })} class="wiki-tag">
						{tag}
					</WikiLink>
				</Fragment>
			))}
		</>
	);
}

/** The properties of a page: its picture, then every property as a row. */
function Infobox(props: {
	properties: Record<string, string>;
	context: MarkupContext;
}) {
	const entries = Object.entries(props.properties);
	if (entries.length === 0) return null;
	const picture = pictureOf(props.properties.image);
	const rows = entries.filter(([key]) => !(key === "image" && picture));
	return (
		<aside class="wiki-infobox" aria-label="Properties">
			{picture && (
				<figure class="wiki-picture">
					<img
						class="wiki-image"
						src={picture.src}
						alt={picture.alt}
						loading="lazy"
					/>
				</figure>
			)}
			{rows.length > 0 && (
				<dl>
					{rows.map(([key, value]) => (
						<Fragment key={key}>
							<dt>{key}</dt>
							<dd>
								{key === "tags" ? (
									<TagLinks value={value} />
								) : (
									<MarkupInline markdown={value} context={props.context} />
								)}
							</dd>
						</Fragment>
					))}
				</dl>
			)}
		</aside>
	);
}

/** The sections of a page, linked. Shown from three headings on. */
function Toc(props: {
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

/**
 * A page's body as the reader sees it: the properties, the "On the map" box (for a live page),
 * the contents, and the text. In the editor's preview, unknown directives are flagged.
 */
export function Content(props: {
	body: string;
	/** The page's slug, for its "On the map" box; left out for an old revision or the editor's preview. */
	slug?: string;
	editor?: boolean;
	/** Takes over clicks on links (see MarkupContext.onInternalLink); the wiki itself follows them. */
	onInternalLink?: MarkupContext["onInternalLink"];
}) {
	const { body, slug, editor = false, onInternalLink } = props;
	const parsed = useMemo(() => parseBody(body), [body]);
	const slugs = useMemo(() => linkSlugs(parsed), [parsed]);
	const pageExists = usePageExistence(slugs);
	const loadDirective = useDirectiveLoader();
	const context = useMemo<MarkupContext>(
		() => ({ pageExists, editorMode: editor, onInternalLink, loadDirective }),
		[pageExists, editor, onInternalLink, loadDirective],
	);
	return (
		<>
			<Infobox properties={parsed.properties} context={context} />
			{slug !== undefined && (
				<WikiLinkedBox slug={slug} sections={parsed.sections} />
			)}
			{parsed.sections.length >= 3 && (
				<Toc sections={parsed.sections} onInternalLink={onInternalLink} />
			)}
			<Markup tree={parsed.tree} context={context} class="wiki-body" />
		</>
	);
}
