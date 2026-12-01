import { Field, Modal, Segmented } from "@aomc-server/block-ui";
import { parseBody } from "@blockmap/shared/wiki";
import {
	DEFAULT_DIRECTIVE_COLUMNS,
	DIRECTIVE_COLUMNS,
	type DirectiveColumn,
} from "@blockmap/shared/wikiApi";
import { useMemo, useState } from "preact/hooks";
import { FILTER_EXAMPLES } from "../filterHelp";
import { currentMap } from "../state";
import {
	type DataBlock,
	dataBlockAttributes,
	dataBlockSource,
	orderColumns,
	type PictureLook,
} from "./blocks";
import {
	COLUMN_TITLES,
	fetchDirective,
	useDirectiveData,
} from "./dataDirectives";
import { createDirectiveCache, type DirectiveError } from "./directiveRequests";
import { PictureLookFields } from "./EditorDialogs";
import { Markup } from "./Markup";
import { getDirective } from "./registry";
import "./editor.css";

/** The blocks that show map or page data, and so have a form. */
export type BuildableName = "features" | "pages" | "map" | "count";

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

type Form = {
	filter: string;
	columns: DirectiveColumn[];
	sort: string;
	/** Map: framed on the features, or an area. */
	frame: "features" | "area";
	corner1: string;
	corner2: string;
	dimension: string;
	look: PictureLook;
	/** Count: of features or of pages. */
	of: "features" | "pages";
};

const blockOf = (name: BuildableName, f: Form): DataBlock => {
	if (name === "features")
		return {
			name,
			filter: f.filter,
			columns: f.columns,
			sort: f.sort as DirectiveColumn,
		};
	if (name === "pages")
		return {
			name,
			filter: f.filter,
			sort: f.sort === "updated" ? "updated" : "title",
		};
	if (name === "count") return { name, of: f.of, filter: f.filter };
	return {
		name,
		filter: f.filter,
		area: f.frame === "area" ? areaOf(f.corner1, f.corner2) : "",
		dimension: f.dimension,
		caption: f.look.caption ?? "",
		width: f.look.width,
		align: f.look.align,
	};
};

/** `x1,z1,x2,z2` from two corners typed as "x, z"; "" until both are whole numbers. */
export function areaOf(corner1: string, corner2: string): string {
	const nums = `${corner1},${corner2}`.split(/[\s,]+/).filter((p) => p !== "");
	return nums.length === 4 && nums.every((n) => /^-?\d+$/.test(n))
		? nums.join(",")
		: "";
}

const countText = (pages: boolean, total: number) => {
	const [one, many] = pages ? ["page", "pages"] : ["feature", "features"];
	return total === 1 ? `1 ${one} matches` : `${total} ${many} match`;
};

/** How many match, live, and what is wrong with the filter when it is. */
function Count(props: {
	pages: boolean;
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
			{countText(props.pages, props.total)}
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
	const [form, setForm] = useState<Form>({
		filter: "",
		columns: [...DEFAULT_DIRECTIVE_COLUMNS],
		sort: name === "pages" ? "title" : "name",
		frame: "features",
		corner1: "",
		corner2: "",
		dimension: "",
		look: {},
		of: "features",
	});
	const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
	const isPages = name === "pages" || (name === "count" && form.of === "pages");
	const isArea = name === "map" && form.frame === "area";
	const areaMissing = isArea && areaOf(form.corner1, form.corner2) === "";

	const block = blockOf(name, form);
	const attributes = dataBlockAttributes(block);
	const source = dataBlockSource(block);
	const tree = useMemo(() => parseBody(source).tree, [source]);
	const loader = useMemo(() => createDirectiveCache(fetchDirective), []);
	// How many match: the count of a count, the total of the others.
	const counted = useDirectiveData<{ total?: number; count?: number }>(
		name === "count" ? "count" : name,
		name === "map"
			? Object.fromEntries(
					Object.entries(attributes).filter(
						([k]) => k !== "width" && k !== "align",
					),
				)
			: attributes,
		loader,
		!areaMissing,
	);
	const context = useMemo(
		() => ({
			editorMode: true,
			loadDirective: loader,
			// A link in the preview stays where it is; the editor is not left.
			onInternalLink: () => true,
		}),
		[loader],
	);
	const dimensions = currentMap.value?.dimensions.filter((d) => !d.archived);

	const toggleColumn = (column: DirectiveColumn) => {
		const next = form.columns.includes(column)
			? form.columns.filter((c) => c !== column)
			: [...form.columns, column];
		if (next.length > 0)
			set({ columns: orderColumns(DIRECTIVE_COLUMNS, next) });
	};

	const examples = isPages ? PAGE_EXAMPLES : FILTER_EXAMPLES.slice(0, 6);
	const helpAnchor = isPages ? "page-filters" : "filters";
	const sorts: readonly { id: string; name: string }[] =
		name === "pages"
			? PAGE_SORTS
			: DIRECTIVE_COLUMNS.map((c) => ({ id: c, name: COLUMN_TITLES[c] }));
	const total = counted.data?.count ?? counted.data?.total ?? null;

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
						disabled={areaMissing}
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

				{name === "count" && (
					<Field label="Count">
						<Segmented
							label="What to count"
							options={["features", "pages"] as const}
							names={{ features: "Features", pages: "Pages" }}
							small
							value={form.of}
							onChange={(of) => set({ of, filter: "" })}
						/>
					</Field>
				)}

				{name === "map" && (
					<Field label="Show">
						<Segmented
							label="What the picture shows"
							options={["features", "area"] as const}
							names={{ features: "Around features", area: "An area" }}
							small
							value={form.frame}
							onChange={(frame) => set({ frame })}
						/>
					</Field>
				)}

				{isArea && (
					<div class="block-area">
						<Field label="Corner" hint="x, z in blocks">
							<input
								type="text"
								inputMode="numeric"
								value={form.corner1}
								placeholder="-200, -150"
								autocomplete="off"
								onInput={(e) => set({ corner1: e.currentTarget.value })}
							/>
						</Field>
						<Field label="Opposite corner" hint="x, z in blocks">
							<input
								type="text"
								inputMode="numeric"
								value={form.corner2}
								placeholder="200, 150"
								autocomplete="off"
								onInput={(e) => set({ corner2: e.currentTarget.value })}
							/>
						</Field>
					</div>
				)}

				{name === "map" && dimensions && dimensions.length > 1 && (
					<Field label="Dimension">
						<select
							value={form.dimension}
							onChange={(e) => set({ dimension: e.currentTarget.value })}
						>
							<option value="">The map's first</option>
							{dimensions.map((d) => (
								<option key={d.slug} value={d.slug}>
									{d.name}
								</option>
							))}
						</select>
					</Field>
				)}

				<Field
					label={
						name === "count"
							? isPages
								? "Pages to count"
								: "Features to count"
							: isArea
								? "Features to draw (optional)"
								: isPages
									? "Pages to show"
									: "Features to show"
					}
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
						value={form.filter}
						placeholder={
							isPages ? "tags:build -has:image" : "type:pin -has:owner"
						}
						autocomplete="off"
						spellcheck={false}
						onInput={(e) => set({ filter: e.currentTarget.value })}
					/>
				</Field>
				<ul class="block-builder-examples" aria-label="Examples of filters">
					{examples.map((e) => (
						<li key={e.text}>
							<button
								type="button"
								class="btn small"
								title={e.note}
								onClick={() => set({ filter: e.text })}
							>
								<code>{e.text}</code>
							</button>
						</li>
					))}
				</ul>
				{!areaMissing && (
					<Count
						pages={isPages}
						error={counted.error}
						total={total}
						loading={counted.loading}
					/>
				)}

				{name === "features" && (
					<fieldset class="block-columns">
						<legend class="label">Columns</legend>
						<div class="block-columns-list">
							{DIRECTIVE_COLUMNS.map((c) => (
								<label key={c} class="check small">
									<input
										type="checkbox"
										checked={form.columns.includes(c)}
										onChange={() => toggleColumn(c)}
									/>
									<span>{COLUMN_TITLES[c]}</span>
								</label>
							))}
						</div>
					</fieldset>
				)}

				{name === "map" && (
					<PictureLookFields
						look={form.look}
						onChange={(look) => set({ look })}
					/>
				)}

				{(name === "features" || name === "pages") && (
					<Field label="Sort by">
						<select
							value={form.sort}
							onChange={(e) => set({ sort: e.currentTarget.value })}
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
