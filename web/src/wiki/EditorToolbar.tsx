import { useEffect, useRef } from "preact/hooks";
import type { DirectiveCategory, DirectiveDefinition } from "./registry";
import "./editor.css";

export type ToolAction =
	| "bold"
	| "italic"
	| "heading"
	| "link"
	| "wikiLink"
	| "image"
	| "list"
	| "quote"
	| "table";

const CATEGORIES: DirectiveCategory[] = [
	"Text",
	"From the map",
	"From the wiki",
];

/** The block menu, grouped, with the name and the one-line description of each block. */
function InsertMenu(props: {
	defs: readonly DirectiveDefinition[];
	onPick: (def: DirectiveDefinition) => void;
}) {
	const ref = useRef<HTMLDetailsElement>(null);
	useEffect(() => {
		const onDown = (e: PointerEvent) => {
			const el = ref.current;
			if (el?.open && !el.contains(e.target as Node)) el.open = false;
		};
		document.addEventListener("pointerdown", onDown);
		return () => document.removeEventListener("pointerdown", onDown);
	}, []);
	return (
		<details
			class="editor-insert"
			ref={ref}
			onToggle={(e) => {
				if (e.currentTarget.open)
					e.currentTarget
						.querySelector(".editor-insert-list")
						?.scrollIntoView({ block: "nearest" });
			}}
			onKeyDown={(e) => {
				if (e.key === "Escape" && ref.current) {
					e.stopPropagation();
					ref.current.open = false;
					ref.current.querySelector("summary")?.focus();
				}
			}}
		>
			<summary class="btn small editor-tool-text">Insert block ▾</summary>
			<div class="editor-insert-list">
				{CATEGORIES.map((cat) => {
					const defs = props.defs.filter((d) => d.category === cat);
					if (defs.length === 0) return null;
					return (
						<div key={cat}>
							<p class="editor-insert-cat">{cat}</p>
							{defs.map((def) => (
								<button
									key={def.name}
									type="button"
									class="plain editor-insert-item"
									onClick={() => {
										if (ref.current) ref.current.open = false;
										props.onPick(def);
									}}
								>
									<span class="editor-insert-name">{def.title}</span>
									<span class="editor-insert-desc">{def.description}</span>
								</button>
							))}
						</div>
					);
				})}
			</div>
		</details>
	);
}

type Tool = {
	action: ToolAction;
	label: string;
	title: string;
	/** Shown as the button's text (a formatting mark looks like the mark it makes). */
	face: "bold" | "italic" | "text" | "code";
};

const TEXT_TOOLS: Tool[] = [
	{ action: "bold", label: "B", title: "Bold (Ctrl+B)", face: "bold" },
	{ action: "italic", label: "I", title: "Italic (Ctrl+I)", face: "italic" },
	{
		action: "heading",
		label: "H",
		title: "Heading: cycles the level of the line",
		face: "text",
	},
	{
		action: "link",
		label: "Link",
		title: "Link to a web address (Ctrl+K)",
		face: "text",
	},
	{
		action: "wikiLink",
		label: "[[ ]]",
		title: "Link to a wiki page",
		face: "code",
	},
	{
		action: "image",
		label: "Picture",
		title: "Picture from the file library",
		face: "text",
	},
];

const BLOCK_TOOLS: Tool[] = [
	{
		action: "list",
		label: "List",
		title: "Bulleted list: marks the lines",
		face: "text",
	},
	{
		action: "quote",
		label: "Quote",
		title: "Quotation: marks the lines",
		face: "text",
	},
	{ action: "table", label: "Table", title: "Table", face: "text" },
];

function ToolButton(props: {
	tool: Tool;
	onRun: (action: ToolAction) => void;
}) {
	const { tool } = props;
	const face =
		tool.face === "bold" ? (
			<strong>{tool.label}</strong>
		) : tool.face === "italic" ? (
			<em>{tool.label}</em>
		) : (
			tool.label
		);
	return (
		<button
			type="button"
			class={`btn small editor-tool ${tool.face === "code" ? "editor-tool-code" : "editor-tool-text"}`}
			title={tool.title}
			aria-label={tool.title}
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => props.onRun(tool.action)}
		>
			{face}
		</button>
	);
}

/**
 * The toolbar above the source. Each button changes the source at its selection; the insert menu
 * writes a block from the registry. `onMouseDown` keeps the selection in the source while a button
 * is pressed.
 */
export function EditorToolbar(props: {
	defs: readonly DirectiveDefinition[];
	onRun: (action: ToolAction) => void;
	onPick: (def: DirectiveDefinition) => void;
	/** The caret is in a table block: the Table button edits it. */
	inTable?: boolean;
}) {
	const blockTools = props.inTable
		? BLOCK_TOOLS.map((t) =>
				t.action === "table"
					? { ...t, label: "Edit table", title: "Edit the table at the caret" }
					: t,
			)
		: BLOCK_TOOLS;
	return (
		<div class="editor-toolbar" role="toolbar" aria-label="Formatting">
			<div class="editor-toolbar-group">
				{TEXT_TOOLS.map((tool) => (
					<ToolButton key={tool.action} tool={tool} onRun={props.onRun} />
				))}
			</div>
			<div class="editor-toolbar-group">
				{blockTools.map((tool) => (
					<ToolButton key={tool.action} tool={tool} onRun={props.onRun} />
				))}
			</div>
			<div class="editor-toolbar-group">
				<InsertMenu defs={props.defs} onPick={props.onPick} />
			</div>
		</div>
	);
}
