import { Field, Modal, Segmented } from "@aomc-server/block-ui";
import { DYE_HEX, DYES } from "@blockmap/shared/colors";
import { parseBody, type TableBlock, writeTable } from "@blockmap/shared/wiki";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Markup } from "./Markup";
import { cellColours } from "./render";
import {
	addColumn,
	addRow,
	closeRect,
	type Grid,
	isMerged,
	merge,
	newGrid,
	type Rect,
	rectOf,
	removeColumn,
	removeRow,
	setBody,
	setCells,
	split,
	toGrid,
	toModel,
} from "./tableGrid";
import "./editor.css";

type At = [number, number];
const ALIGNS = ["", "left", "center", "right"] as const;
const ALIGN_NAMES = {
	"": "Auto",
	left: "Left",
	center: "Centre",
	right: "Right",
};
const VIEWS = ["edit", "preview"] as const;
const VIEW_NAMES = { edit: "Edit", preview: "Preview" };

/** The cells to draw: each merged cell once, at its top left slot, with its size. */
function placed(grid: Grid) {
	const seen = new Set<unknown>();
	const out: { r: number; c: number; rows: number; cols: number }[] = [];
	grid.forEach((row, r) => {
		row.forEach((cell, c) => {
			if (seen.has(cell)) return;
			seen.add(cell);
			out.push({
				r,
				c,
				cols: row.filter((x) => x === cell).length,
				rows: grid.filter((g) => g.includes(cell)).length,
			});
		});
	});
	return out;
}

const lines = (text: string) => text.split("\n").length;

/** On the document while a drag selects cells. */
const CELL_DRAG = "table-cell-drag";
const EDGE = "var(--chrome)";
const TINT = "color-mix(in srgb, var(--chrome) 22%, transparent)";

/**
 * The selection as drawn on one cell: a line along each of its sides that is on the edge of the
 * selected block, so the block has one outline; and a tint when several cells are selected.
 */
function selectionShadow(
	rect: Rect,
	at: { r: number; c: number; rows: number; cols: number },
	tint: boolean,
): string | undefined {
	const { r, c, rows, cols } = at;
	const inside =
		r + rows - 1 >= rect.r1 &&
		r <= rect.r2 &&
		c + cols - 1 >= rect.c1 &&
		c <= rect.c2;
	if (!inside) return undefined;
	const sides = [
		r === rect.r1 && `inset 0 2px 0 0 ${EDGE}`,
		r + rows - 1 === rect.r2 && `inset 0 -2px 0 0 ${EDGE}`,
		c === rect.c1 && `inset 2px 0 0 0 ${EDGE}`,
		c + cols - 1 === rect.c2 && `inset -2px 0 0 0 ${EDGE}`,
		tint && `inset 0 0 0 100vmax ${TINT}`,
	].filter((x): x is string => typeof x === "string");
	return sides.join(", ") || undefined;
}

/**
 * A grid editor for a `table` block. Select cells by dragging across them, shift-clicking, or
 * clicking a row's or column's handle; the tools act on the selection.
 */
export function TableBuilder(props: {
	/** The table being edited, or null for a new one. */
	table: TableBlock | null;
	onSave: (source: string) => void;
	onClose: () => void;
}) {
	const [grid, setGrid] = useState<Grid>(() =>
		props.table ? toGrid(props.table.model) : newGrid(3, 3),
	);
	const [caption, setCaption] = useState(props.table?.caption ?? "");
	const [widths, setWidths] = useState(props.table?.widths ?? "");
	const [anchor, setAnchor] = useState<At>([0, 0]);
	const [focus, setFocus] = useState<At>([0, 0]);
	const [dragging, setDragging] = useState(false);
	const [view, setView] = useState<(typeof VIEWS)[number]>("edit");

	// A drag that leaves the cell it began in selects cells, not text: the cell under the pointer is
	// found wherever the events go (a textarea keeps them while it selects its text).
	useEffect(() => {
		if (!dragging) return;
		const start = anchor;
		const move = (e: PointerEvent) => {
			const td = document
				.elementFromPoint(e.clientX, e.clientY)
				?.closest<HTMLElement>(".table-grid td[data-at]");
			const at = td?.dataset.at?.split(",").map(Number);
			if (at?.length !== 2) return;
			const [r = 0, c = 0] = at;
			if (r === start[0] && c === start[1]) return;
			e.preventDefault();
			if (!root.classList.contains(CELL_DRAG)) {
				// From here on the drag selects cells: no text is selected anywhere until it ends.
				root.classList.add(CELL_DRAG);
				if (document.activeElement instanceof HTMLTextAreaElement)
					document.activeElement.blur();
			}
			window.getSelection()?.removeAllRanges();
			setFocus([r, c]);
		};
		const noText = (e: Event) => {
			if (root.classList.contains(CELL_DRAG)) e.preventDefault();
		};
		const stop = () => setDragging(false);
		const root = document.documentElement;
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		document.addEventListener("selectstart", noText);
		return () => {
			root.classList.remove(CELL_DRAG);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", stop);
			window.removeEventListener("pointercancel", stop);
			document.removeEventListener("selectstart", noText);
		};
	}, [dragging, anchor]);

	const rows = grid.length;
	const cols = grid[0]?.length ?? 1;
	const rect: Rect = useMemo(
		() => closeRect(grid, rectOf(anchor, focus)),
		[grid, anchor, focus],
	);
	const first = grid[rect.r1]?.[rect.c1];
	const selected = new Set(
		grid
			.slice(rect.r1, rect.r2 + 1)
			.flatMap((row) => row.slice(rect.c1, rect.c2 + 1)),
	);
	const canMerge = selected.size > 1;
	const canSplit = selected.size === 1 && isMerged(grid, rect.r1, rect.c1);
	const allHeader = [...selected].every((c) => c.header);
	const height = rect.r2 - rect.r1 + 1;
	const width = rect.c2 - rect.c1 + 1;

	const select = (a: At, b: At = a) => {
		setAnchor(a);
		setFocus(b);
	};
	const edit = (next: Grid, sel?: At) => {
		setGrid(next);
		if (sel) select(sel);
	};
	const clamp = (g: Grid, [r, c]: At): At => [
		Math.min(r, g.length - 1),
		Math.min(c, (g[0]?.length ?? 1) - 1),
	];
	const deleteRows = () => {
		let g = grid;
		for (let r = rect.r2; r >= rect.r1; r--) g = removeRow(g, r);
		edit(g, clamp(g, [rect.r1, rect.c1]));
	};
	const deleteColumns = () => {
		let g = grid;
		for (let c = rect.c2; c >= rect.c1; c--) g = removeColumn(g, c);
		edit(g, clamp(g, [rect.r1, rect.c1]));
	};

	const columnWidths = widths
		.split(",")
		.map((w) => w.trim())
		.filter((w) => /^\d{1,3}(?:\.\d+)?%$/.test(w));
	const source = writeTable({ caption, widths, model: toModel(grid) });
	const preview = useMemo(
		() => (view === "preview" ? parseBody(source).tree : null),
		[view, source],
	);

	const handle = (e: MouseEvent, a: At, b: At) => {
		if (e.shiftKey) setFocus(b);
		else select(a, b);
	};

	return (
		<Modal
			title={props.table ? "Edit table" : "New table"}
			wide
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						onClick={() => props.onSave(source)}
					>
						{props.table ? "Update table" : "Insert table"}
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<div class="table-builder">
				<div class="table-bar">
					<Segmented
						label="View"
						options={VIEWS}
						names={VIEW_NAMES}
						small
						value={view}
						onChange={setView}
					/>
					<span class="muted table-status">
						{view === "edit" &&
							(selected.size > 1
								? `${height} ${height === 1 ? "row" : "rows"} × ${width} ${width === 1 ? "column" : "columns"} selected`
								: `Row ${rect.r1 + 1}, column ${rect.c1 + 1}`)}
					</span>
				</div>

				{view === "edit" ? (
					<>
						<div class="table-tools">
							<fieldset class="table-group">
								<legend>Cells</legend>
								<button
									type="button"
									class="btn small"
									disabled={!canMerge}
									title="Make the selected cells one cell"
									onClick={() => edit(merge(grid, rect), [rect.r1, rect.c1])}
								>
									Merge
								</button>
								<button
									type="button"
									class="btn small"
									disabled={!canSplit}
									title="Split a merged cell back into single cells"
									onClick={() => edit(split(grid, rect.r1, rect.c1))}
								>
									Split
								</button>
							</fieldset>
							<fieldset class="table-group">
								<legend>Rows</legend>
								<button
									type="button"
									class="btn small"
									onClick={() =>
										edit(addRow(grid, rect.r1), [rect.r1, rect.c1])
									}
								>
									+ Above
								</button>
								<button
									type="button"
									class="btn small"
									onClick={() =>
										edit(addRow(grid, rect.r2 + 1), [rect.r2 + 1, rect.c1])
									}
								>
									+ Below
								</button>
								<button
									type="button"
									class="btn small"
									disabled={height >= rows}
									onClick={deleteRows}
								>
									Delete{height > 1 ? ` ${height}` : ""}
								</button>
							</fieldset>
							<fieldset class="table-group">
								<legend>Columns</legend>
								<button
									type="button"
									class="btn small"
									onClick={() =>
										edit(addColumn(grid, rect.c1), [rect.r1, rect.c1])
									}
								>
									+ Left
								</button>
								<button
									type="button"
									class="btn small"
									onClick={() =>
										edit(addColumn(grid, rect.c2 + 1), [rect.r1, rect.c2 + 1])
									}
								>
									+ Right
								</button>
								<button
									type="button"
									class="btn small"
									disabled={width >= cols}
									onClick={deleteColumns}
								>
									Delete{width > 1 ? ` ${width}` : ""}
								</button>
							</fieldset>
							<fieldset class="table-group">
								<legend>Look</legend>
								<button
									type="button"
									class={allHeader ? "btn small on" : "btn small"}
									aria-pressed={allHeader}
									title="Header cells are bold, and header rows at the top are the table's head"
									onClick={() =>
										edit(setCells(grid, rect, { header: !allHeader }))
									}
								>
									Header
								</button>
								<Segmented
									label="Alignment"
									options={ALIGNS}
									names={ALIGN_NAMES}
									small
									value={first?.align ?? ""}
									onChange={(a) =>
										edit(setCells(grid, rect, { align: a || null }))
									}
								/>
							</fieldset>
							<fieldset class="table-group table-swatches">
								<legend>Colour</legend>
								<button
									type="button"
									class={
										first?.bg ? "table-swatch none" : "table-swatch none on"
									}
									title="No colour"
									aria-label="No colour"
									onClick={() => edit(setCells(grid, rect, { bg: null }))}
								/>
								{DYES.map((dye) => (
									<button
										type="button"
										class={
											first?.bg === dye ? "table-swatch on" : "table-swatch"
										}
										style={{ background: DYE_HEX[dye] }}
										title={dye.replace("_", " ")}
										aria-label={dye.replace("_", " ")}
										onClick={() => edit(setCells(grid, rect, { bg: dye }))}
									/>
								))}
							</fieldset>
						</div>

						<div class="table-scroll">
							<table class="table-grid">
								{columnWidths.length > 0 && (
									<colgroup>
										<col />
										{columnWidths.map((w) => (
											<col style={{ width: w }} />
										))}
									</colgroup>
								)}
								<thead>
									<tr>
										<th class="table-corner" />
										{Array.from({ length: cols }, (_, c) => (
											<th>
												<button
													type="button"
													class={
														c >= rect.c1 && c <= rect.c2
															? "table-handle on"
															: "table-handle"
													}
													title="Select the column (shift-click: several)"
													aria-label={`Select column ${c + 1}`}
													onClick={(e) => handle(e, [0, c], [rows - 1, c])}
												>
													{c + 1}
												</button>
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{grid.map((row, r) => (
										<tr>
											<th>
												<button
													type="button"
													class={
														r >= rect.r1 && r <= rect.r2
															? "table-handle on"
															: "table-handle"
													}
													title="Select the row (shift-click: several)"
													aria-label={`Select row ${r + 1}`}
													onClick={(e) => handle(e, [r, 0], [r, cols - 1])}
												>
													{r + 1}
												</button>
											</th>
											{placed(grid)
												.filter((x) => x.r === r)
												.map(({ c, rows: down, cols: across }) => {
													const cell = row[c];
													if (!cell) return null;
													return (
														<td
															colSpan={across}
															rowSpan={down}
															class={cell.header ? "head" : undefined}
															style={{
																...cellColours(cell.bg),
																boxShadow: selectionShadow(
																	rect,
																	{ r, c, rows: down, cols: across },
																	selected.size > 1,
																),
															}}
															data-at={`${r},${c}`}
														>
															<textarea
																rows={Math.max(1, lines(cell.body))}
																value={cell.body}
																placeholder={cell.header ? "Heading" : ""}
																style={{ textAlign: cell.align ?? undefined }}
																aria-label={`Row ${r + 1}, column ${c + 1}`}
																onPointerDown={(e) => {
																	if (e.button !== 0) return;
																	if (e.shiftKey) {
																		e.preventDefault();
																		setFocus([r, c]);
																		return;
																	}
																	select([r, c]);
																	setDragging(true);
																}}
																onFocus={() => {
																	if (!dragging && !selected.has(cell))
																		select([r, c]);
																}}
																onInput={(e) =>
																	setGrid(
																		setBody(grid, r, c, e.currentTarget.value),
																	)
																}
															/>
														</td>
													);
												})}
										</tr>
									))}
								</tbody>
							</table>
						</div>
						<p class="muted table-hint">
							Drag across cells, or click a row or column number, to select
							several. Cells take Markdown: lists, links and pictures.
						</p>
					</>
				) : (
					preview && <Markup tree={preview} class="table-preview" />
				)}

				<div class="table-options">
					<Field label="Caption">
						<input
							type="text"
							value={caption}
							onInput={(e) => setCaption(e.currentTarget.value)}
						/>
					</Field>
					<Field label="Column widths" hint="Optional, such as 30%,20%,50%.">
						<input
							type="text"
							value={widths}
							placeholder="Automatic"
							onInput={(e) => setWidths(e.currentTarget.value)}
						/>
					</Field>
				</div>
			</div>
		</Modal>
	);
}
