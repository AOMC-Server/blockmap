import { parseBody, plainText } from "@blockmap/shared/wiki";
import { useMemo } from "preact/hooks";
import type { MarkupContext } from "./context";
import "./directives";
import type { Root } from "./mdast";
import { createState, Footnotes, renderNode, renderNodes } from "./render";

export type { MarkupContext } from "./context";

/** A parsed page body (`parseBody(…).tree`) as elements. Never injects HTML. */
export function Markup(props: {
	tree: Root;
	context?: MarkupContext;
	class?: string;
}) {
	const state = createState(props.tree, props.context);
	return (
		<div class={props.class ? `wiki-markup ${props.class}` : "wiki-markup"}>
			{renderNode(props.tree, state)}
			<Footnotes state={state} />
		</div>
	);
}

/**
 * The first paragraph of some markdown (a page or section summary, feature popup text) as inline
 * content, with no block around it, so it fits into a popup line or a list row.
 */
export function MarkupInline(props: {
	markdown: string;
	context?: MarkupContext;
	class?: string;
}) {
	const { markdown, context } = props;
	const content = useMemo(() => {
		const tree = parseBody(markdown).tree;
		const first = tree.children.find((n) => n.type === "paragraph");
		return { tree, first, text: first ? "" : plainText(markdown) };
	}, [markdown]);
	const state = createState(content.tree, context, true);
	return (
		<span
			class={
				props.class ? `wiki-markup-inline ${props.class}` : "wiki-markup-inline"
			}
		>
			{content.first
				? renderNodes(content.first.children, state)
				: content.text}
		</span>
	);
}
