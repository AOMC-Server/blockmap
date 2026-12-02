import { parseBody } from "@blockmap/shared/wiki";
import type { ComponentChildren } from "preact";
import { FILTER_EXAMPLES, FILTER_FIELDS } from "../filterHelp";
import { useScrollToHash } from "./Frame";
import { Markup } from "./Markup";
import { isModifiedClick } from "./navigation";
import { goto, scrollToHash, wikiLocation } from "./router";
import "./directives";
import { type DirectiveCategory, directiveDefinitions } from "./registry";
import "./editor.css";

/** The sections of Help, in the order they are listed. Each has an address: /wiki/Special:Help#<id>. */
const SECTIONS = [
	{ id: "basics", title: "How the wiki works" },
	{ id: "formatting", title: "Formatting" },
	{ id: "blocks", title: "Blocks" },
	{ id: "filters", title: "Map filters" },
	{ id: "page-filters", title: "Page filters" },
] as const;

const CATEGORIES: DirectiveCategory[] = [
	"Text",
	"From the map",
	"From the wiki",
];

const FORMATTING: { source: string; note?: string }[] = [
	{ source: "**bold**" },
	{ source: "*italic*" },
	{ source: "~~struck out~~" },
	{ source: "`code`" },
	{
		source: "[Link text](https://example.com)",
		note: "A web address. It opens in a new tab.",
	},
	{
		source: "[[Spawn Plaza]]",
		note: "A link to a wiki page. It shows red while the page does not exist.",
	},
	{
		source: "[[Spawn Plaza|the plaza]]",
		note: "A link to a page, with other words.",
	},
	{
		source: "[[Player:Steve_01]]",
		note: "A link to a player's page, with their head; it shows their name. Every player has one, even before anyone writes it.",
	},
	{
		source: "[[Player:Steve_01?uuid=8667ba71-b85a-4004-af54-457a9734eed8]]",
		note: "The same, naming the player by UUID so that the link stays theirs if they change their name. The [[ suggestions write it this way.",
	},
	{
		source: "[[Spawn Plaza#Overview]]",
		note: "A link to a heading of a page.",
	},
	{
		source: '![Alt text](/files/pic.png "Caption"){width=240 align=right}',
		note: "A picture from the file library, with a caption, 240 pixels wide, on the right.",
	},
	{
		source: ':count{of="pages"}',
		note: "A number that stays up to date. See Count below.",
	},
	{ source: "- one\n- two", note: "A bulleted list." },
	{ source: "1. first\n2. second", note: "A numbered list." },
	{ source: "- [x] done\n- [ ] to do", note: "A task list." },
	{ source: "> A quotation.", note: "Set off from the text." },
	{
		source: "## A heading",
		note: "A section of the page. Two or more headings on a page make a contents box.",
	},
];

const PROPERTIES_EXAMPLE = `---
tags: spawn, plaza, build
image: /files/wiki-images/spawn-plaza.png
built by: Omil
---
The plaza is the ring of pale stone around the spawn.`;

const TABLE_EXAMPLE = `| Name | Built |
| --- | --- |
| Frostwatch Keep | 1.4 |
| Lakeside Market | 1.2 |`;

/** A section link that moves within Help without a page load (like the contents of a page). */
function SectionLink(props: { id: string; children: ComponentChildren }) {
	return (
		<a
			href={`#${props.id}`}
			onClick={(e) => {
				if (isModifiedClick(e)) return;
				e.preventDefault();
				const { pathname, search } = wikiLocation.value;
				goto(`${pathname}${search}#${props.id}`);
				scrollToHash(`#${props.id}`);
			}}
		>
			{props.children}
		</a>
	);
}

function Source(props: { children: string }) {
	return (
		<pre class="help-source">
			<code>{props.children}</code>
		</pre>
	);
}

/** Markdown as it reads, drawn with the page renderer. */
function Sample(props: { source: string; class?: string }) {
	const tree = parseBody(props.source).tree;
	return (
		<div class={props.class ?? "help-sample"}>
			<Markup tree={tree} />
		</div>
	);
}

/** The basics: pages, their addresses, the map, properties, pictures, the licence. */
function Basics() {
	return (
		<section id="basics" class="help-section">
			<h2>How the wiki works</h2>
			<ul class="help-points">
				<li>
					<strong>Pages.</strong> Every page has a title and text written in
					Markdown. Anyone can read them. Editors change them, and every change
					is kept in the history, so an older version can be compared or
					restored.
				</li>
				<li>
					<strong>Addresses.</strong> A page is at <code>/wiki/Title</code>,
					with underscores for spaces. Write <code>[[Title]]</code> to link to a
					page, <code>[[Title#Section]]</code> to link to a heading, and{" "}
					<code>[[Title|words]]</code> to show other words. A link to a page
					that does not exist yet is red: click it to create the page.
				</li>
				<li>
					<strong>The map.</strong> A link to the map works in a page: copy an
					address from the map's address bar, and the link opens the map there.
					Links to layers, players, files and other pages work the same way.
				</li>
				<li>
					<strong>On the map.</strong> A feature, layer or player can be linked
					to a page. On the map, the feature's popup then shows the page's
					summary with a Read button, and the page's box lists what on the map
					links to it. A feature linked to a page has no popup text of its own.
				</li>
				<li>
					<strong>Pictures.</strong> The editor's Picture button, or pasting or
					dropping a picture in the text, adds one: it is kept in the file
					library's Wiki folder, where everyone can see it. In the text a
					picture is <code>![What it shows](/files/Wiki/picture.png)</code>.
					Text in quotes after the address is its caption, and{" "}
					<code>{"{width=50% align=right}"}</code> after it sizes it (pixels or
					a share of the column) and places it (left, right or center; the text
					runs beside left and right). The Picture button sets all of these.
					Pictures from other websites are not loaded.
				</li>
				<li>
					<strong>Unsaved text</strong> is kept in this browser until you save
					or discard it.
				</li>
				<li>
					<strong>Licence.</strong> Page text is available under the Creative
					Commons Attribution-ShareAlike 4.0 licence (CC BY-SA 4.0).
				</li>
			</ul>

			<h3 id="properties">Properties</h3>
			<p>
				The lines at the top of the source, between two <code>---</code> lines,
				are the page's properties. Each line is <code>name: value</code>:
			</p>
			<Source>{PROPERTIES_EXAMPLE}</Source>
			<p>
				<code>tags</code> lists the page's tags, separated by commas; the Tags
				page lists them all. <code>image</code> is the picture at the top of the
				page. Any other property is shown in the page's box, and page filters
				can search it (<code>built by:Omil</code>).
			</p>
		</section>
	);
}

function Formatting() {
	return (
		<section id="formatting" class="help-section">
			<h2>Formatting</h2>
			<p>
				Type what is on the left; the right column is what readers see. The
				samples are drawn live.
			</p>
			<table class="help-table help-cheat">
				<thead>
					<tr>
						<th scope="col">You type</th>
						<th scope="col">Readers see</th>
					</tr>
				</thead>
				<tbody>
					{FORMATTING.map((row) => (
						<tr key={row.source}>
							<td>
								<code>{row.source}</code>
								{row.note && <p class="muted help-note">{row.note}</p>}
							</td>
							<td>
								<Sample source={row.source} class="help-sample-cell" />
							</td>
						</tr>
					))}
				</tbody>
			</table>

			<h3>Tables</h3>
			<p>
				A table has a header row, then one row per line. The{" "}
				<strong>Table</strong> button in the editor opens a grid editor for a
				table block (below), and with the caret inside one, edits it.
			</p>
			<Source>{TABLE_EXAMPLE}</Source>
			<Sample source={TABLE_EXAMPLE} />
			<p>
				For merged cells, colours or lists and pictures in a cell, write a{" "}
				<code>table</code> block. <code>|-</code> starts a new row,{" "}
				<code>|</code> starts a cell and <code>!</code> a header cell (
				<code>||</code> and <code>!!</code> put several on one line). Before a
				cell's <code>|</code> you may give <code>colspan</code>,{" "}
				<code>rowspan</code>, <code>bg</code> (a dye name or #rrggbb),{" "}
				<code>align</code> and <code>valign</code>. A cell holds ordinary
				Markdown on the lines that follow. Use one colon more than any block
				inside a cell. The label is the caption and <code>widths</code> sets the
				columns.
			</p>
			<Source>{RICH_TABLE_EXAMPLE}</Source>
			<Sample source={RICH_TABLE_EXAMPLE} />
		</section>
	);
}

/** The attribute examples of a block, as they are written. */
function attributeExample(name: string, example: string | undefined) {
	if (name === "[label]") return example ? `[${example}]` : "[…]";
	return example ? `${name}="${example}"` : name;
}

function BlockHelp(props: {
	def: ReturnType<typeof directiveDefinitions>[number];
}) {
	const { def } = props;
	return (
		<section id={`block-${def.name}`} class="help-block">
			<div class="help-block-head">
				<h4>{def.title}</h4>
				<span class="badge">{def.category}</span>
			</div>
			<p>{def.description}</p>
			{def.attributes.length > 0 ? (
				<>
					<p class="help-label">Attributes</p>
					<table class="help-table">
						<thead>
							<tr>
								<th scope="col">Attribute</th>
								<th scope="col">What it does</th>
								<th scope="col">Example</th>
							</tr>
						</thead>
						<tbody>
							{def.attributes.map((a) => (
								<tr key={a.name}>
									<td>
										<code>{a.name}</code>
										{a.required && <span class="muted"> (required)</span>}
									</td>
									<td>{a.description}</td>
									<td>
										<code class="help-attribute-example">
											{attributeExample(a.name, a.example)}
										</code>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</>
			) : null}
			<p class="help-label">Syntax</p>
			<Source>{def.example}</Source>
			<p class="help-label">Shows</p>
			<Sample source={def.example} />
		</section>
	);
}

function Blocks() {
	const defs = directiveDefinitions();
	return (
		<section id="blocks" class="help-section">
			<h2>Blocks</h2>
			<p>
				A block shows something that changes on its own, such as the features of
				the map, so a page never needs updating by hand. Insert one from{" "}
				<strong>Insert block</strong> in the editor: its form shows what the
				block will show before it is inserted.
			</p>
			<p>
				There are two shapes. A <em>box</em> wraps text between a line with its
				name after three colons and a line of three colons (<code>:::note</code>{" "}
				… <code>:::</code>). A <em>block</em> stands on its own line after two
				colons, with its settings in braces (
				<code>
					::features{"{"}filter="has:page"{"}"}
				</code>
				). Attributes are separated by spaces, and their values are in quotes.
			</p>
			{CATEGORIES.map((cat) => {
				const group = defs.filter((d) => d.category === cat);
				if (group.length === 0) return null;
				return (
					<div key={cat}>
						<h3 class="help-category">{cat}</h3>
						{group.map((def) => (
							<BlockHelp key={def.name} def={def} />
						))}
					</div>
				);
			})}
		</section>
	);
}

function MapFilters() {
	return (
		<section id="filters" class="help-section">
			<h2>Map filters</h2>
			<p>
				The map's filter, the <strong>Feature table</strong> and{" "}
				<strong>Map picture</strong> blocks all use this language. Terms are
				separated by spaces, and all of them must match. A term with{" "}
				<code>-</code> in front leaves out what it matches.
			</p>
			<table class="help-table">
				<thead>
					<tr>
						<th scope="col">Term</th>
						<th scope="col">What it matches</th>
					</tr>
				</thead>
				<tbody>
					{FILTER_FIELDS.map((f) => (
						<tr key={f.term}>
							<td>
								<code>{f.term}</code>
							</td>
							<td>{f.text}</td>
						</tr>
					))}
				</tbody>
			</table>
			<h3>Examples</h3>
			<table class="help-table">
				<thead>
					<tr>
						<th scope="col">Filter</th>
						<th scope="col">Finds</th>
					</tr>
				</thead>
				<tbody>
					{FILTER_EXAMPLES.map((e) => (
						<tr key={e.text}>
							<td>
								<code>{e.text}</code>
							</td>
							<td>{e.note}</td>
						</tr>
					))}
				</tbody>
			</table>
		</section>
	);
}

function PageFilters() {
	const rows: [string, string][] = [
		["word", "In the title or the text. “Quotes” match a phrase."],
		[
			"tags:build",
			"Pages with this tag. Values ignore capitals; tags:a,b is either tag.",
		],
		["tag:build", "The same as tags:build."],
		[
			"built by:Omil",
			'Pages whose property has this value. Quote a value with spaces: built by:"Omil Lee".',
		],
		["has:image", "Pages that have this property, whatever its value."],
		["-tags:history", "Leaves out the pages that match the term."],
	];
	return (
		<section id="page-filters" class="help-section">
			<h2>Page filters</h2>
			<p>
				The <strong>Page list</strong> block and the wiki's search take a page
				filter. It looks at the title, the text, the tags and the properties of
				each page.
			</p>
			<table class="help-table">
				<thead>
					<tr>
						<th scope="col">Term</th>
						<th scope="col">What it matches</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(([term, text]) => (
						<tr key={term}>
							<td>
								<code>{term}</code>
							</td>
							<td>{text}</td>
						</tr>
					))}
				</tbody>
			</table>
			<p class="help-note">
				There is no <code>or</code> and no brackets: every term must match.
			</p>
		</section>
	);
}

/**
 * The help of the wiki: how it works, the formatting, every block, and the filter terms. The
 * frame (title and layout) is the caller's; this is the content, scrolled to the address's section.
 */
export const RICH_TABLE_EXAMPLE = `::::table[Farms]{widths="30%,35%,35%"}
! Farm
! colspan=2 | Output
|-
| rowspan=2 bg=light_blue | Iron
| 3,000 / h
| - golems
- hoppers
|-
| bg=yellow align=center | Gold
| 500 / h
::::`;

export function HelpPage() {
	useScrollToHash(true);
	return (
		<div class="help-page">
			<nav class="help-toc" aria-label="On this page">
				{SECTIONS.map((s) => (
					<SectionLink key={s.id} id={s.id}>
						{s.title}
					</SectionLink>
				))}
			</nav>
			<Basics />
			<Formatting />
			<Blocks />
			<MapFilters />
			<PageFilters />
		</div>
	);
}
