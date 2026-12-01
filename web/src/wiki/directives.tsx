import type { DirectiveContext } from "./context";
import { Count, Features, MapPicture, Pages } from "./dataDirectives";
import type { DirectiveNode } from "./mdast";
import {
	type DirectiveDefinition,
	directiveAttributes,
	registerDirective,
} from "./registry";
import { directiveLabel } from "./render";

export {
	type DirectiveAttribute,
	type DirectiveCategory,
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

const LABEL_ATTRIBUTE = {
	name: "[label]",
	description: "A heading for the box, in square brackets after the name.",
	example: "Remember",
};

const callout = (
	kind: "note" | "warning",
	meta: Pick<DirectiveDefinition, "title" | "description" | "example">,
): DirectiveDefinition => ({
	name: kind,
	...meta,
	category: "Text",
	forms: ["container"],
	attributes: [LABEL_ATTRIBUTE],
	render: (node, ctx) => <Callout kind={kind} node={node} ctx={ctx} />,
});

/** Collapsed content: `:::spoiler{title="Title"}` or `:::spoiler[Title]`. Native disclosure, so it works from the keyboard. */
const spoiler: DirectiveDefinition = {
	name: "spoiler",
	title: "Spoiler",
	description:
		"Content hidden under a heading until the reader opens it, for plot twists and answers.",
	category: "Text",
	forms: ["container"],
	attributes: [
		{
			name: "title",
			description:
				"The heading shown while the content is hidden. Default: Spoiler.",
			example: "What happened next",
		},
		{
			name: "[label]",
			description: "The same heading, in square brackets after the name.",
			example: "What happened next",
		},
	],
	example:
		':::spoiler{title="What happened next"}\nThe founders left the server after the first winter.\n:::',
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
	title: "Feature table",
	description:
		"A table of the map features that match a filter, with the columns you choose.",
	category: "From the map",
	forms: ["leaf"],
	attributes: [
		{
			name: "filter",
			description:
				"Which features to list, in the map's filter language (see Map filters). Empty: all features.",
			example: "has:page",
		},
		{
			name: "columns",
			description:
				"Columns, separated by commas: name, owner, builders, coordinates, layer, page, summary. Default: name, layer, coordinates.",
			example: "name,owner,page",
		},
		{
			name: "sort",
			description: "The column to sort the rows by. Default: name.",
			example: "owner",
		},
		{
			name: "dimension",
			description:
				"Only the features in this dimension, by its name as in the address (overworld, nether, end). Default: all.",
			example: "overworld",
		},
	],
	example:
		'::features{filter="has:page" columns="name,layer,page" sort="name"}',
	render: (node, ctx) => (
		<Features attributes={directiveAttributes(node)} context={ctx} />
	),
};

/** `::pages{filter sort limit}`: the pages the filter matches, with their summaries. */
const pages: DirectiveDefinition = {
	name: "pages",
	title: "Page list",
	description:
		"The wiki pages that match a filter on their tags or properties, with their summaries.",
	category: "From the wiki",
	forms: ["leaf"],
	attributes: [
		{
			name: "filter",
			description:
				"Which pages to list, in the page filter language: tags:name, key:value, has:key, words. Empty: all pages.",
			example: "tags:build",
		},
		{
			name: "sort",
			description:
				"title (alphabetical, the default) or updated (the latest change first).",
			example: "updated",
		},
		{
			name: "limit",
			description: "How many pages to show, from 1 to 500. Default: 500.",
			example: "10",
		},
	],
	example: '::pages{filter="has:tags" sort="updated" limit="10"}',
	render: (node, ctx) => (
		<Pages attributes={directiveAttributes(node)} context={ctx} />
	),
};

/** `::map[caption]{filter dimension area x z radius width align}`: a picture of part of the map, which opens the map there. */
const map: DirectiveDefinition = {
	name: "map",
	title: "Map picture",
	description:
		"A picture of part of the map: around the features that match a filter, or of an area by its coordinates. Clicking it opens the map there.",
	category: "From the map",
	forms: ["leaf"],
	attributes: [
		{
			name: "filter",
			description:
				"Which features to show, in the map's filter language (see Map filters). Empty: all features. Without an area, the picture is framed on them.",
			example: "has:page",
		},
		{
			name: "area",
			description:
				"An area to show instead, by two corners in blocks: x1,z1,x2,z2.",
			example: "-200,-150,200,150",
		},
		{
			name: "x",
			description:
				"Or the area around a point: its x in blocks (with z, and radius).",
			example: "120",
		},
		{ name: "z", description: "The point's z in blocks.", example: "-40" },
		{
			name: "radius",
			description: "How many blocks around the point to show. Default: 64.",
			example: "100",
		},
		{
			name: "dimension",
			description:
				"The dimension to show, by its name as in the address. Default: the map's default dimension.",
			example: "overworld",
		},
		{
			name: "width",
			description:
				"How wide, as a picture's: pixels or a share of the column (300, 50%). The text in [ ] is the caption.",
			example: "50%",
		},
		{
			name: "align",
			description:
				"left or right (the text runs beside it), or center. Default: its own line.",
			example: "right",
		},
	],
	example: '::map[Around spawn]{area="-128,-128,128,128" width="60%"}',
	render: (node, ctx) => (
		<MapPicture
			attributes={directiveAttributes(node)}
			context={ctx}
			caption={node.children.length > 0 ? ctx.renderNodes(node.children) : null}
		/>
	),
};

/** `:count{of filter dimension area}`: a number in the text, kept up to date. */
const count: DirectiveDefinition = {
	name: "count",
	title: "Count",
	description:
		"A number in the text that stays up to date: how many features match a filter (in an area, if you give one), or how many pages.",
	category: "From the map",
	forms: ["text"],
	attributes: [
		{
			name: "of",
			description: "features (the default) or pages.",
			example: "pages",
		},
		{
			name: "filter",
			description:
				"What to count: features in the map's filter language, pages in the page filter language. Empty: all.",
			example: "layer:Builds",
		},
		{
			name: "area",
			description:
				"Only features in an area, by two corners (x1,z1,x2,z2), as for a map picture. Or x, z and radius.",
			example: "-500,-500,500,500",
		},
		{ name: "x", description: "With z and radius: the area around a point." },
		{ name: "z", description: "With x and radius: the area around a point." },
		{ name: "radius", description: "Blocks around x, z. Default: 64." },
		{
			name: "dimension",
			description: "Only features in this dimension. Needed with an area.",
			example: "overworld",
		},
	],
	example: 'The wiki has :count{of="pages"} pages.',
	render: (node, ctx) => (
		<Count attributes={directiveAttributes(node)} context={ctx} />
	),
};

registerDirective(
	callout("note", {
		title: "Note",
		description: "A box that sets a remark apart from the text.",
		example:
			":::note[Remember]\nAnyone can read this page. Only editors can change it.\n:::",
	}),
);
registerDirective(
	callout("warning", {
		title: "Warning",
		description:
			"A box for something that can go wrong, or that people must not miss.",
		example:
			":::warning[Careful]\nThe furnace is still hot. Wait before you open it.\n:::",
	}),
);
registerDirective(spoiler);
registerDirective(features);
registerDirective(pages);
registerDirective(map);
registerDirective(count);
