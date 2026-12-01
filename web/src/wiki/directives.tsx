import type { DirectiveContext } from "./context";
import { Features, MapPicture, Pages } from "./dataDirectives";
import type { DirectiveNode } from "./mdast";
import {
	type DirectiveDefinition,
	directiveAttributes,
	registerDirective,
} from "./registry";
import { directiveLabel } from "./render";

export {
	type DirectiveDefinition,
	type DirectiveForm,
	directiveAttributes,
	getDirective,
	registerDirective,
} from "./registry";

function Callout(props: {
	kind: "note" | "warning";
	node: DirectiveNode;
	ctx: DirectiveContext;
}) {
	const { label, body } = directiveLabel(props.node);
	const title = label?.length
		? props.ctx.renderNodes(label)
		: props.kind === "note"
			? "Note"
			: "Warning";
	return (
		<aside class={`wiki-callout wiki-callout-${props.kind}`} role="note">
			<div class="wiki-callout-title">{title}</div>
			<div class="wiki-callout-body">{props.ctx.renderNodes(body)}</div>
		</aside>
	);
}

const callout = (kind: "note" | "warning"): DirectiveDefinition => ({
	name: kind,
	forms: ["container"],
	render: (node, ctx) => <Callout kind={kind} node={node} ctx={ctx} />,
});

/** Collapsed content: `:::spoiler{title="Title"}` or `:::spoiler[Title]`. Native disclosure, so it works from the keyboard. */
const spoiler: DirectiveDefinition = {
	name: "spoiler",
	forms: ["container"],
	render: (node, ctx) => {
		const { label, body } = directiveLabel(node);
		const attribute = node.attributes?.title;
		const title = attribute
			? attribute
			: label?.length
				? ctx.renderNodes(label)
				: "Spoiler";
		return (
			<details class="wiki-spoiler">
				<summary>{title}</summary>
				<div class="wiki-spoiler-body">{ctx.renderNodes(body)}</div>
			</details>
		);
	},
};

/** `::features{filter columns sort dimension}`: the features the filter matches, as a table. */
const features: DirectiveDefinition = {
	name: "features",
	forms: ["leaf"],
	render: (node, ctx) => (
		<Features attributes={directiveAttributes(node)} context={ctx} />
	),
};

/** `::pages{filter sort limit}`: the pages the filter matches, with their summaries. */
const pages: DirectiveDefinition = {
	name: "pages",
	forms: ["leaf"],
	render: (node, ctx) => (
		<Pages attributes={directiveAttributes(node)} context={ctx} />
	),
};

/** `::map{filter dimension}`: a picture of the features the filter matches, which opens the map there. */
const map: DirectiveDefinition = {
	name: "map",
	forms: ["leaf"],
	render: (node, ctx) => (
		<MapPicture attributes={directiveAttributes(node)} context={ctx} />
	),
};

registerDirective(callout("note"));
registerDirective(callout("warning"));
registerDirective(spoiler);
registerDirective(features);
registerDirective(pages);
registerDirective(map);
