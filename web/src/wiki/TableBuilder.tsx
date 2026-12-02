import { Field, Modal, Segmented } from "@aomc-server/block-ui";
import { DYE_HEX, DYES } from "@blockmap/shared/colors";
import { type TableBlock, writeTable } from "@blockmap/shared/wiki";
import { useMemo, useState } from "preact/hooks";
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

/** A grid editor for a `table` block: merge, split, colour and add or remove rows and columns. */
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

	const rect: Rect = useMemo(
		() => closeRect(grid, rectOf(anchor, focus)),
		[grid, anchor, focus],
	);
	const first = grid[rect.r1]?.[rect.c1];
	const single = rect.r1 === rect.r2 && rect.c1 === rect.c2;
	const mergedHere = first !== undefined && isMerged(grid, rect.r1, rect.c1);
	const canMerge =
		!single && grid.slice(rect.r1, rect.r2 + 1).flat().length > 1;

	const edit = (next: Grid, sel?: At) => {
		setGrid(next);
		if (sel) {
			setAnchor(sel);
			setFocus(sel);
		}
	};
	const clamp = (g: Grid, [r, c]: At): At => [
		Math.min(r, g.length - 1),
		Math.min(c, (g[0]?.length ?? 1) - 1),
	];

	const source = writeTable({ caption, widths, model: toModel(grid) });
	const cells: { r: number; c: number; rows: number; cols: number }[] = [];
	const seen = new Set<unknown>();
	grid.forEach((row, r) => {
		row.forEach((cell, c) => {
			if (seen.has(cell)) return;
			seen.add(cell);
			cells.push({
				r,
				c,
				cols: row.filter((x) => x === cell).length,
				rows: grid.filter((g) => g.includes(cell)).length,
			});
		});
	});
	const allHeader = grid
		.slice(rect.r1, rect.r2 + 1)
		.flatMap((row) => row.slice(rect.c1, rect.c2 + 1))
		.every((c) => c.header);

	return (
		<Modal
			title="Table"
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
				<div class="table-tools">
					<button
						type="button"
						class="btn small"
						disabled={!canMerge}
						onClick={() => edit(merge(grid, rect), [rect.r1, rect.c1])}
					>
						Merge cells
					</button>
					<button
						type="button"
						class="btn small"
						disabled={!mergedHere || !single}
						onClick={() => edit(split(grid, rect.r1, rect.c1))}
					>
						Split cell
					</button>
					<button
						type="button"
						class="btn small"
						onClick={() => edit(addRow(grid, rect.r1), [rect.r1, rect.c1])}
					>
						Row above
					</button>
					<button
						type="button"
						class="btn small"
						onClick={() =>
							edit(addRow(grid, rect.r2 + 1), [rect.r2 + 1, rect.c1])
						}
					>
						Row below
					</button>
					<button
						type="button"
						class="btn small"
						onClick={() => edit(addColumn(grid, rect.c1), [rect.r1, rect.c1])}
					>
						Column left
					</button>
					<button
						type="button"
						class="btn small"
						onClick={() =>
							edit(addColumn(grid, rect.c2 + 1), [rect.r1, rect.c2 + 1])
						}
					>
						Column right
					</button>
					<button
						type="button"
						class="btn small"
						disabled={grid.length - (rect.r2 - rect.r1 + 1) < 1}
						onClick={() => {
							let g = grid;
							for (let r = rect.r2; r >= rect.r1; r--) g = removeRow(g, r);
							edit(g, clamp(g, [rect.r1, rect.c1]));
						}}
					>
						Delete row
					</button>
					<button
						type="button"
						class="btn small"
						disabled={(grid[0]?.length ?? 0) - (rect.c2 - rect.c1 + 1) < 1}
						onClick={() => {
							let g = grid;
							for (let c = rect.c2; c >= rect.c1; c--) g = removeColumn(g, c);
							edit(g, clamp(g, [rect.r1, rect.c1]));
						}}
					>
						Delete column
					</button>
				</div>

				<div class="table-tools">
					<label class="table-check">
						<input
							type="checkbox"
							checked={allHeader}
							onChange={() =>
								edit(setCells(grid, rect, { header: !allHeader }))
							}
						/>{" "}
						Header
					</label>
					<Segmented
						label="Alignment"
						options={ALIGNS}
						names={ALIGN_NAMES}
						small
						value={first?.align ?? ""}
						onChange={(a) => edit(setCells(grid, rect, { align: a || null }))}
					/>
					<fieldset class="table-swatches" aria-label="Background">
						<button
							type="button"
							class={first?.bg ? "table-swatch" : "table-swatch on"}
							title="No colour"
							aria-label="No colour"
							onClick={() => edit(setCells(grid, rect, { bg: null }))}
						/>
						{DYES.map((dye) => (
							<button
								type="button"
								class={first?.bg === dye ? "table-swatch on" : "table-swatch"}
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
						<tbody>
							{grid.map((row, r) => (
								<tr>
									{cells
										.filter((x) => x.r === r)
										.map(({ c, rows, cols }) => {
											const cell = row[c];
											if (!cell) return null;
											const inside =
												r + rows - 1 >= rect.r1 &&
												r <= rect.r2 &&
												c + cols - 1 >= rect.c1 &&
												c <= rect.c2;
											return (
												<td
													colSpan={cols}
													rowSpan={rows}
													class={inside ? "selected" : undefined}
													style={
														cell.bg
															? {
																	background:
																		DYE_HEX[cell.bg as keyof typeof DYE_HEX] ??
																		cell.bg,
																}
															: undefined
													}
												>
													<textarea
														rows={2}
														class={cell.header ? "table-head" : undefined}
														value={cell.body}
														aria-label={`Row ${r + 1}, column ${c + 1}`}
														onMouseDown={(e) => {
															if (!e.shiftKey) return;
															e.preventDefault();
															setFocus([r, c]);
														}}
														onFocus={() => {
															setAnchor([r, c]);
															setFocus([r, c]);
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
				<p class="muted">
					Click a cell, then shift-click another to select a block of cells. A
					cell takes Markdown.
				</p>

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
							onInput={(e) => setWidths(e.currentTarget.value)}
						/>
					</Field>
				</div>
			</div>
		</Modal>
	);
}
