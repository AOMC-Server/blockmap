import { DYE_HEX } from "@blockmap/shared/colors";
import {
	type ComponentChildren,
	cloneElement,
	Fragment,
	isValidElement,
} from "preact";
import type { DirectiveContext, MarkupContext } from "./context";
import {
	classifyLink,
	type InternalLinkTarget,
	libraryImageSrc,
	targetHref,
} from "./links";
import type { Content, DirectiveNode, NodeOf, Nodes } from "./mdast";
import { isModifiedClick, navigate } from "./navigation";
import { playerHeadUrl } from "./playerLinks";
import { directiveComponent, directiveForm, getDirective } from "./registry";

type Footnote = { number: number; refs: number };

/** What one rendering of a tree shares: the definitions to resolve references with, and the footnotes met so far. */
export type RenderState = {
	ctx: DirectiveContext;
	origin: string;
	definitions: Map<string, NodeOf<"definition">>;
	footnoteDefinitions: Map<string, NodeOf<"footnoteDefinition">>;
	footnotes: Map<string, Footnote>;
	/** Inline mode (summaries and popups) has no footnote list, so references are left out. */
	inline: boolean;
	/** Inside a table cell, whose positions are in the cell's own text, not the page's. */
	inCell: number;
};

/** The blocks that say where they start in the text, with `markSource`. */
const MARKED = new Set([
	"paragraph",
	"heading",
	"code",
	"blockquote",
	"list",
	"listItem",
	"thematicBreak",
	"table",
	"wikiTable",
	"leafDirective",
	"containerDirective",
	"footnoteDefinition",
]);

/** `data-src` for a node, with `markSource`: where it starts in the text. */
function sourceMark(node: Nodes, state: RenderState): { "data-src"?: number } {
	if (!state.ctx.markSource || state.inCell > 0) return {};
	const offset = node.position?.start.offset;
	return offset === undefined ? {} : { "data-src": offset };
}

const identifier = (id: string) => id.toLowerCase();

export function createState(
	tree: Nodes,
	context: MarkupContext | undefined,
	inline = false,
): RenderState {
	const definitions = new Map<string, NodeOf<"definition">>();
	const footnoteDefinitions = new Map<string, NodeOf<"footnoteDefinition">>();
	const visit = (node: Nodes) => {
		if (node.type === "definition") {
			const id = identifier(node.identifier);
			if (!definitions.has(id)) definitions.set(id, node);
		} else if (node.type === "footnoteDefinition") {
			const id = identifier(node.identifier);
			if (!footnoteDefinitions.has(id)) footnoteDefinitions.set(id, node);
		}
		if ("children" in node) for (const c of node.children as Nodes[]) visit(c);
	};
	visit(tree);
	const state: RenderState = {
		ctx: undefined as never,
		origin: context?.origin ?? location.origin,
		definitions,
		footnoteDefinitions,
		footnotes: new Map(),
		inline,
		inCell: 0,
	};
	state.ctx = {
		...context,
		renderChildren: (node) => renderNodes(node.children, state),
		renderNodes: (nodes) => renderNodes(nodes, state),
	};
	return state;
}

function scrollToSection(section: string, e: MouseEvent): boolean {
	const el = document.getElementById(section);
	if (!el) return false;
	e.preventDefault();
	el.scrollIntoView();
	history.replaceState(null, "", `#${encodeURIComponent(section)}`);
	return true;
}

function Anchor(props: {
	href: string;
	target: InternalLinkTarget;
	state: RenderState;
	missing: boolean;
	title?: string | null;
	children: ComponentChildren;
}) {
	const { target, state } = props;
	const onClick = (e: MouseEvent) => {
		if (e.defaultPrevented || isModifiedClick(e)) return;
		const handled = state.ctx.onInternalLink?.(target, e, {
			missing: props.missing,
		});
		if (handled === true) {
			e.preventDefault();
			return;
		}
		if (target.kind === "wiki" && target.slug === "") {
			if (target.section) scrollToSection(target.section, e);
			return;
		}
		e.preventDefault();
		navigate(props.href);
	};
	// A link to a player's page has their head beside it.
	// A head is asked for when the link names the player by UUID, or the page is known to exist
	// (or nothing is checking): not for a name the map does not know.
	const exists =
		target.kind === "wiki" ? state.ctx.pageExists?.(target.slug) : undefined;
	const player =
		target.kind === "wiki" &&
		!props.missing &&
		(target.uuid || exists === true || state.ctx.pageExists === undefined)
			? playerHeadUrl(target.slug, target.uuid)
			: null;
	return (
		<a
			href={props.href}
			class={props.missing ? "wiki-link wiki-missing" : "wiki-link"}
			title={
				props.missing
					? "This page doesn't exist yet"
					: (props.title ?? undefined)
			}
			onClick={onClick}
		>
			{player !== null && (
				<img
					class="wiki-link-head"
					src={player}
					alt=""
					width={16}
					height={16}
					loading="lazy"
					onError={(e) => {
						// Not a player the map knows: no head.
						e.currentTarget.style.display = "none";
					}}
				/>
			)}
			{props.children}
		</a>
	);
}

function missing(target: InternalLinkTarget, state: RenderState): boolean {
	return (
		target.kind === "wiki" &&
		target.slug !== "" &&
		// A link that names the player by UUID is to them, which needs no asking.
		!target.uuid &&
		state.ctx.pageExists?.(target.slug) === false
	);
}

function renderLink(
	url: string,
	title: string | null | undefined,
	children: ComponentChildren,
	state: RenderState,
): ComponentChildren {
	const target = classifyLink(url, state.origin);
	switch (target.kind) {
		case "invalid":
			return children;
		case "external":
			return (
				<a
					href={target.href}
					title={title ?? undefined}
					target="_blank"
					rel="noopener noreferrer nofollow"
				>
					{children}
				</a>
			);
		default:
			return (
				<Anchor
					href={targetHref(target)}
					target={target}
					state={state}
					missing={missing(target, state)}
					title={title}
				>
					{children}
				</Anchor>
			);
	}
}

type Picture = {
	width?: string;
	align?: "left" | "right" | "center";
};

function renderImage(
	url: string,
	alt: string | null | undefined,
	title: string | null | undefined,
	state: RenderState,
	picture?: Picture,
): ComponentChildren {
	const src = libraryImageSrc(url, state.origin);
	if (src === null) return alt ?? "";
	return (
		<img
			class={
				picture?.align ? `wiki-image align-${picture.align}` : "wiki-image"
			}
			src={src}
			alt={alt ?? ""}
			title={title ?? undefined}
			loading="lazy"
			style={picture?.width ? { width: picture.width } : undefined}
		/>
	);
}

/**
 * A paragraph that is one picture: shown as a figure, with its title as the caption, sized and
 * placed as its options say.
 */
function renderFigure(
	node: NodeOf<"image">,
	state: RenderState,
): ComponentChildren {
	const src = libraryImageSrc(node.url, state.origin);
	if (src === null) return <p>{node.alt ?? ""}</p>;
	const picture = node.data?.picture;
	const align = picture?.align ?? "none";
	return (
		<figure
			class={`wiki-figure align-${align}`}
			style={picture?.width ? { width: picture.width } : undefined}
		>
			<img
				class="wiki-figure-image"
				src={src}
				alt={node.alt ?? ""}
				loading="lazy"
			/>
			{node.title && <figcaption>{node.title}</figcaption>}
		</figure>
	);
}

/** The picture a paragraph consists of, if that is all it has. */
function onlyImage(node: NodeOf<"paragraph">): NodeOf<"image"> | null {
	const content = node.children.filter(
		(c) => !(c.type === "text" && c.value.trim() === ""),
	);
	const first = content[0];
	return content.length === 1 && first?.type === "image" ? first : null;
}

function renderText(value: string, state: RenderState): ComponentChildren {
	if (!state.ctx.preserveLineBreaks || !value.includes("\n")) return value;
	return value.split("\n").map((line, i) => (
		<Fragment key={i}>
			{i > 0 && <br />}
			{line}
		</Fragment>
	));
}

/** The label of a directive (`:::name[label]`), and the content that is left. */
export function directiveLabel(node: DirectiveNode): {
	label: readonly Nodes[] | null;
	body: readonly Content[];
} {
	if (node.type !== "containerDirective") {
		return { label: node.children, body: [] };
	}
	const first = node.children[0];
	if (first?.type === "paragraph" && first.data?.directiveLabel) {
		return { label: first.children, body: node.children.slice(1) };
	}
	return { label: null, body: node.children };
}

function DirectiveWarning(props: { children: ComponentChildren }) {
	return (
		<span class="wiki-directive-warning" role="note">
			{props.children}
		</span>
	);
}

function renderDirective(node: DirectiveNode, state: RenderState) {
	const form = directiveForm(node);
	const def = getDirective(node.name);
	const Component = directiveComponent(node.name);
	const wrong = def !== undefined && !def.forms.includes(form);
	if (def && Component && !wrong) {
		return <Component node={node} ctx={state.ctx} />;
	}

	const warning = state.ctx.editorMode ? (
		<DirectiveWarning>
			{def
				? `Directive :${node.name} doesn't take the ${form} form`
				: `Unknown directive :${node.name}`}
		</DirectiveWarning>
	) : null;
	if (node.type === "containerDirective") {
		return (
			<>
				{warning}
				{renderNodes(node.children, state)}
			</>
		);
	}
	if (node.type === "leafDirective") {
		return (
			<>
				{warning && <p>{warning}</p>}
				{node.children.length > 0 && <p>{renderNodes(node.children, state)}</p>}
			</>
		);
	}
	return (
		<>
			{warning}
			{node.children.length > 0
				? renderNodes(node.children, state)
				: `:${node.name}`}
		</>
	);
}

function renderList(node: NodeOf<"list">, state: RenderState) {
	const items = node.children.map((item) => {
		const tight = !node.spread && !item.spread;
		const children = tight
			? item.children.map((child) =>
					child.type === "paragraph"
						? renderNodes(child.children, state)
						: renderNode(child, state),
				)
			: renderNodes(item.children, state);
		const task = typeof item.checked === "boolean";
		return (
			<li class={task ? "wiki-task" : undefined}>
				{task && (
					<input
						type="checkbox"
						checked={item.checked === true}
						disabled
						aria-label={item.checked ? "Done" : "Not done"}
					/>
				)}
				{children}
			</li>
		);
	});
	return node.ordered ? (
		<ol start={node.start != null && node.start !== 1 ? node.start : undefined}>
			{items}
		</ol>
	) : (
		<ul>{items}</ul>
	);
}

/** A table cell's background (a dye or #rrggbb) with a text colour that reads on it. */
export function cellColours(bg: string | null) {
	if (!bg) return undefined;
	const hex = (DYE_HEX as Record<string, string | undefined>)[bg] ?? bg;
	const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) =>
		Number.parseInt(hex.slice(i, i + 2), 16),
	);
	const dark = (r * 299 + g * 587 + b * 114) / 1000 < 140;
	return { background: hex, color: dark ? "#fff" : "#111" };
}

function inCell<T>(state: RenderState, render: () => T): T {
	state.inCell++;
	try {
		return render();
	} finally {
		state.inCell--;
	}
}

function renderWikiTable(node: NodeOf<"wikiTable">, state: RenderState) {
	// Leading rows made only of header cells are the table's head.
	const headRows = node.children.findIndex((r) =>
		r.children.some((c) => !c.header),
	);
	const split = headRows < 0 ? node.children.length : headRows;
	const row = (r: NodeOf<"wikiTableRow">) => (
		<tr {...sourceMark(r, state)}>
			{r.children.map((c) => {
				const Tag = c.header ? "th" : "td";
				return (
					<Tag
						colSpan={c.colspan > 1 ? c.colspan : undefined}
						rowSpan={c.rowspan > 1 ? c.rowspan : undefined}
						style={{
							...cellColours(c.bg),
							textAlign: c.align ?? undefined,
							verticalAlign: c.valign ?? undefined,
						}}
					>
						{inCell(state, () => renderNodes(c.children, state))}
					</Tag>
				);
			})}
		</tr>
	);
	const offset = node.position?.start.offset;
	const onEdit = state.ctx.onEditTable;
	return (
		<div class="wiki-table-block">
			{onEdit && offset !== undefined && (
				<div class="wiki-table-tools">
					<button
						type="button"
						class="btn small"
						onClick={() => onEdit(offset)}
					>
						Edit table
					</button>
				</div>
			)}
			<div class="wiki-table-wrap">
				<table class="wiki-rich-table">
					{node.caption && <caption>{node.caption}</caption>}
					{node.widths && (
						<colgroup>
							{node.widths.map((w) => (
								<col style={{ width: w }} />
							))}
						</colgroup>
					)}
					{split > 0 && <thead>{node.children.slice(0, split).map(row)}</thead>}
					<tbody>{node.children.slice(split).map(row)}</tbody>
				</table>
			</div>
		</div>
	);
}

function renderTable(node: NodeOf<"table">, state: RenderState) {
	const align = node.align ?? [];
	const [head, ...body] = node.children;
	const cell = (Tag: "th" | "td", c: NodeOf<"tableCell">, i: number) => (
		<Tag style={align[i] ? { textAlign: align[i] } : undefined}>
			{renderNodes(c.children, state)}
		</Tag>
	);
	return (
		<div class="wiki-table-wrap">
			<table>
				{head && (
					<thead>
						<tr>{head.children.map((c, i) => cell("th", c, i))}</tr>
					</thead>
				)}
				{body.length > 0 && (
					<tbody>
						{body.map((row) => (
							<tr {...sourceMark(row, state)}>
								{row.children.map((c, i) => cell("td", c, i))}
							</tr>
						))}
					</tbody>
				)}
			</table>
		</div>
	);
}

function renderFootnoteReference(
	node: NodeOf<"footnoteReference">,
	state: RenderState,
) {
	const id = identifier(node.identifier);
	if (state.inline || !state.footnoteDefinitions.has(id)) return null;
	let note = state.footnotes.get(id);
	if (!note) {
		note = { number: state.footnotes.size + 1, refs: 0 };
		state.footnotes.set(id, note);
	}
	note.refs++;
	const prefix = state.ctx.idPrefix ?? "";
	const ref = refId(prefix, note.number, note.refs);
	return (
		<sup class="wiki-footnote-ref">
			<a id={ref} href={`#${prefix}fn-${note.number}`}>
				{note.number}
			</a>
		</sup>
	);
}

const refId = (prefix: string, n: number, k: number) =>
	`${prefix}fnref-${n}${k > 1 ? `-${k}` : ""}`;

/** The footnotes the text referred to, in the order they were referred to. */
export function Footnotes(props: { state: RenderState }) {
	const { state } = props;
	const prefix = state.ctx.idPrefix ?? "";
	const items: ComponentChildren[] = [];
	const ids = [...state.footnotes.keys()];
	// Rendering a footnote can refer to further ones, which join the end of the list.
	for (let i = 0; i < ids.length; i++) {
		const id = ids[i] as string;
		const note = state.footnotes.get(id) as Footnote;
		const def = state.footnoteDefinitions.get(id);
		if (!def) continue;
		const back = Array.from({ length: note.refs }, (_, k) => (
			<a
				class="wiki-footnote-back"
				href={`#${refId(prefix, note.number, k + 1)}`}
				aria-label="Back to the reference"
			>
				{" "}
				↩
			</a>
		));
		const last = def.children.at(-1);
		const blocks =
			last?.type === "paragraph"
				? [
						...def.children.slice(0, -1).map((c) => renderNode(c, state)),
						<p>
							{renderNodes(last.children, state)}
							{back}
						</p>,
					]
				: [renderNodes(def.children, state), <p>{back}</p>];
		items.push(<li id={`${prefix}fn-${note.number}`}>{blocks}</li>);
		for (const next of state.footnotes.keys()) {
			if (!ids.includes(next)) ids.push(next);
		}
	}
	if (items.length === 0) return null;
	return (
		<section class="wiki-footnotes" aria-label="Footnotes">
			<hr />
			<ol>{items}</ol>
		</section>
	);
}

export function renderNodes(
	nodes: readonly Nodes[],
	state: RenderState,
): ComponentChildren {
	return nodes.map((node) => renderNode(node, state));
}

export function renderNode(node: Nodes, state: RenderState): ComponentChildren {
	const out = renderOne(node, state);
	if (!MARKED.has(node.type)) return out;
	const mark = sourceMark(node, state);
	return mark["data-src"] !== undefined && isValidElement(out)
		? cloneElement(out, mark)
		: out;
}

function renderOne(node: Nodes, state: RenderState): ComponentChildren {
	switch (node.type) {
		case "root":
			return renderNodes(node.children, state);
		case "paragraph": {
			const image = onlyImage(node);
			if (image) return renderFigure(image, state);
			return <p>{renderNodes(node.children, state)}</p>;
		}
		case "heading": {
			const depth = Math.min(Math.max(node.depth, 2), 6);
			const Tag = `h${depth}` as "h2";
			const id = node.data?.id;
			return (
				<Tag id={id}>
					{renderNodes(node.children, state)}
					{id && (
						<a
							class="wiki-anchor"
							href={`#${encodeURIComponent(id)}`}
							aria-label="Link to this section"
						>
							#
						</a>
					)}
				</Tag>
			);
		}
		case "text":
			return renderText(node.value, state);
		case "emphasis":
			return <em>{renderNodes(node.children, state)}</em>;
		case "strong":
			return <strong>{renderNodes(node.children, state)}</strong>;
		case "delete":
			return <del>{renderNodes(node.children, state)}</del>;
		case "inlineCode":
			return <code>{node.value}</code>;
		case "code": {
			const lang =
				node.lang && /^[\w+#.-]{1,30}$/.test(node.lang) ? node.lang : null;
			return (
				<pre class="wiki-code">
					<code class={lang ? `language-${lang}` : undefined}>
						{node.value}
					</code>
				</pre>
			);
		}
		case "blockquote":
			return <blockquote>{renderNodes(node.children, state)}</blockquote>;
		case "list":
			return renderList(node, state);
		case "listItem":
			return <li>{renderNodes(node.children, state)}</li>;
		case "thematicBreak":
			return <hr />;
		case "break":
			return <br />;
		case "link":
			return renderLink(
				node.url,
				node.title,
				renderNodes(node.children, state),
				state,
			);
		case "linkReference": {
			const def = state.definitions.get(identifier(node.identifier));
			const children = renderNodes(node.children, state);
			return def ? renderLink(def.url, def.title, children, state) : children;
		}
		case "image":
			// A summary (a popup, a list) is words only.
			if (state.inline) return null;
			return renderImage(
				node.url,
				node.alt,
				node.title,
				state,
				node.data?.picture,
			);
		case "imageReference": {
			if (state.inline) return null;
			const def = state.definitions.get(identifier(node.identifier));
			return def
				? renderImage(def.url, node.alt, def.title, state)
				: (node.alt ?? "");
		}
		case "definition":
		case "footnoteDefinition":
			return null;
		case "footnoteReference":
			return renderFootnoteReference(node, state);
		case "table":
			return renderTable(node, state);
		case "wikiTable":
			return renderWikiTable(node, state);
		case "tableRow":
		case "tableCell":
		case "wikiTableRow":
		case "wikiTableCell":
			return null;
		case "wikiLink": {
			const target: InternalLinkTarget = {
				kind: "wiki",
				slug: node.slug,
				section: node.section,
				...(node.uuid ? { uuid: node.uuid } : {}),
			};
			return (
				<Anchor
					href={targetHref(target)}
					target={target}
					state={state}
					missing={missing(target, state)}
				>
					{renderNodes(node.children, state)}
				</Anchor>
			);
		}
		case "textDirective":
		case "leafDirective":
		case "containerDirective":
			return renderDirective(node, state);
		default:
			return null;
	}
}
