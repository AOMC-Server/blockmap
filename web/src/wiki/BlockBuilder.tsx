import { Field, Modal } from "@aomc-server/block-ui";
import { parseBody } from "@blockmap/shared/wiki";
import {
	DEFAULT_DIRECTIVE_COLUMNS,
	DIRECTIVE_COLUMNS,
	type DirectiveColumn,
} from "@blockmap/shared/wikiApi";
import { useMemo, useState } from "preact/hooks";
import { FILTER_EXAMPLES } from "../filterHelp";
import {
	type DataBlock,
	dataBlockAttributes,
	dataBlockSource,
	orderColumns,
} from "./blocks";
import {
	COLUMN_TITLES,
	fetchDirective,
	useDirectiveData,
} from "./dataDirectives";
import { createDirectiveCache, type DirectiveError } from "./directiveRequests";
import { Markup } from "./Markup";
import { getDirective } from "./registry";
import "./editor.css";

/** The blocks that show map or page data, and so have a form. */
export type BuildableName = "features" | "pages" | "map";

const PAGE_EXAMPLES: readonly { text: string; note: string }[] = [
	{ text: "tags:build", note: "Pages tagged build" },
	{ text: "has:tags", note: "Pages with any tags" },
	{ text: "has:image", note: "Pages with a picture" },
	{ text: "-tags:history", note: "Pages not tagged history" },
	{ text: "spawn", note: "Pages with the word spawn" },
];

const PAGE_SORTS = [
	{ id: "title", name: "Title" },
	{ id: "updated", name: "Last changed" },
] as const;

const blockOf = (
	name: BuildableName,
	filter: string,
	columns: readonly DirectiveColumn[],
	sort: string,
): DataBlock => {
	if (name === "features")
		return { name, filter, columns, sort: sort as DirectiveColumn };
	if (name === "pages")
		return { name, filter, sort: sort === "updated" ? "updated" : "title" };
	return { name, filter };
};

const countText = (name: BuildableName, total: number) => {
	const [one, many] =
		name === "pages" ? ["page", "pages"] : ["feature", "features"];
	return total === 1 ? `1 ${one} matches` : `${total} ${many} match`;
};

/** How many match, live, and what is wrong with the filter when it is. */
function Count(props: {
	name: BuildableName;
	error: DirectiveError | null;
	total: number | null;
	loading: boolean;
}) {
	if (props.error) {
		const where =
			props.error.at === null ? "" : ` (at character ${props.error.at + 1})`;
		return (
			<p class="block-count error" role="status">
				{props.error.message}
				{where}
			</p>
		);
	}
	if (props.total === null)
		return (
			<p class="block-count" role="status">
				{props.loading ? "Counting…" : " "}
			</p>
		);
	return (
		<p class="block-count ok" role="status" aria-live="polite">
			{countText(props.name, props.total)}
		</p>
	);
}

/**
 * The form of a data block: what to match, how to show it, and a live preview drawn by the same
 * components that draw it in a page. Insert writes the directive.
 */
export function BlockBuilder(props: {
	name: BuildableName;
	onInsert: (source: string) => void;
	onClose: () => void;
}) {
	const { name } = props;
	const def = getDirective(name);
	const isPages = name === "pages";
	const [filter, setFilter] = useState("");
	const [columns, setColumns] = useState<DirectiveColumn[]>([
		...DEFAULT_DIRECTIVE_COLUMNS,
	]);
	const [sort, setSort] = useState<string>(isPages ? "title" : "name");

	const block = blockOf(name, filter, columns, sort);
	const attributes = dataBlockAttributes(block);
	const source = dataBlockSource(block);
	const tree = useMemo(() => parseBody(source).tree, [source]);
	const loader = useMemo(() => createDirectiveCache(fetchDirective), []);
	const count = useDirectiveData<{ total: number }>(name, attributes, loader);
	const context = useMemo(
		() => ({
			editorMode: true,
			loadDirective: loader,
			// A link in the preview stays where it is; the editor is not left.
			onInternalLink: () => true,
		}),
		[loader],
	);

	const toggleColumn = (column: DirectiveColumn) => {
		const next = columns.includes(column)
			? columns.filter((c) => c !== column)
			: [...columns, column];
		if (next.length > 0) setColumns(orderColumns(DIRECTIVE_COLUMNS, next));
	};

	const examples = isPages ? PAGE_EXAMPLES : FILTER_EXAMPLES.slice(0, 6);
	const helpAnchor = isPages ? "page-filters" : "filters";
	const sorts: readonly { id: string; name: string }[] = isPages
		? PAGE_SORTS
		: DIRECTIVE_COLUMNS.map((c) => ({ id: c, name: COLUMN_TITLES[c] }));

	return (
		<Modal
			title={def?.title ?? name}
			wide
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						onClick={() => props.onInsert(source)}
					>
						Insert block
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<div class="block-builder">
				<p>
					{def?.description}{" "}
					<a
						href={`/wiki/Special:Help#block-${name}`}
						target="_blank"
						rel="noopener"
					>
						About this block
					</a>
				</p>

				<Field
					label={isPages ? "Pages to show" : "Features to show"}
					hint={
						<>
							Words and terms of the {isPages ? "page filter" : "map filter"},
							all of which must match. Empty shows everything.{" "}
							<a
								href={`/wiki/Special:Help#${helpAnchor}`}
								target="_blank"
								rel="noopener"
							>
								Filter help
							</a>
						</>
					}
				>
					<input
						type="text"
						value={filter}
						placeholder={
							isPages ? "tags:build -has:image" : "type:pin -has:owner"
						}
						autocomplete="off"
						spellcheck={false}
						onInput={(e) => setFilter(e.currentTarget.value)}
					/>
				</Field>
				<ul class="block-builder-examples" aria-label="Examples of filters">
					{examples.map((e) => (
						<li key={e.text}>
							<button
								type="button"
								class="btn small"
								title={e.note}
								onClick={() => setFilter(e.text)}
							>
								<code>{e.text}</code>
							</button>
						</li>
					))}
				</ul>
				<Count
					name={name}
					error={count.error}
					total={count.data?.total ?? null}
					loading={count.loading}
				/>

				{name === "features" && (
					<fieldset class="block-columns">
						<legend class="label">Columns</legend>
						<div class="block-columns-list">
							{DIRECTIVE_COLUMNS.map((c) => (
								<label key={c} class="check small">
									<input
										type="checkbox"
										checked={columns.includes(c)}
										onChange={() => toggleColumn(c)}
									/>
									<span>{COLUMN_TITLES[c]}</span>
								</label>
							))}
						</div>
					</fieldset>
				)}

				{name !== "map" && (
					<Field label="Sort by">
						<select
							value={sort}
							onChange={(e) => setSort(e.currentTarget.value)}
						>
							{sorts.map((s) => (
								<option key={s.id} value={s.id}>
									{s.name}
								</option>
							))}
						</select>
					</Field>
				)}

				<div>
					<p class="label block-preview-head">Preview</p>
					<section class="block-preview" aria-label="Preview">
						<Markup tree={tree} context={context} />
					</section>
				</div>
			</div>
		</Modal>
	);
}
