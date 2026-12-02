import type { TableCell, TableModel } from "@blockmap/shared/wiki";

/**
 * A table as a rectangle of slots. A merged cell fills several slots with the same object, so
 * spans follow from the shape and can never contradict it.
 */
export type Grid = TableCell[][];

export const emptyCell = (header = false): TableCell => ({
	header,
	colspan: 1,
	rowspan: 1,
	bg: null,
	align: null,
	valign: null,
	body: "",
});

export const newGrid = (rows: number, cols: number): Grid =>
	Array.from({ length: rows }, (_, r) =>
		Array.from({ length: cols }, () => emptyCell(r === 0)),
	);

export function toGrid(model: TableModel): Grid {
	const grid: Grid = [];
	const taken = (r: number, c: number) => grid[r]?.[c] !== undefined;
	model.rows.forEach((row, r) => {
		grid[r] ??= [];
		let c = 0;
		for (const cell of row) {
			while (taken(r, c)) c++;
			const shared = { ...cell };
			for (let dr = 0; dr < cell.rowspan; dr++) {
				for (let dc = 0; dc < cell.colspan; dc++) {
					const line = grid[r + dr] ?? [];
					grid[r + dr] = line;
					line[c + dc] = shared;
				}
			}
			c += cell.colspan;
		}
	});
	const width = Math.max(1, ...grid.map((row) => row.length));
	for (let r = 0; r < grid.length; r++) {
		const line = grid[r] ?? [];
		grid[r] = line;
		for (let c = 0; c < width; c++) line[c] ??= emptyCell(line[0]?.header);
	}
	return grid;
}

export function toModel(grid: Grid): TableModel {
	const seen = new Set<TableCell>();
	return {
		rows: grid.map((row, r) => {
			const cells: TableCell[] = [];
			row.forEach((cell) => {
				if (seen.has(cell)) return;
				seen.add(cell);
				const rows = grid.slice(r).filter((g) => g.includes(cell)).length;
				const cols = row.filter((x) => x === cell).length;
				cells.push({ ...cell, rowspan: rows, colspan: cols });
			});
			return cells;
		}),
	};
}

/** A grid with its cells copied, so that a change does not touch the one it came from. */
function copy(grid: Grid): Grid {
	const map = new Map<TableCell, TableCell>();
	return grid.map((row) =>
		row.map((c) => {
			let n = map.get(c);
			if (!n) {
				n = { ...c };
				map.set(c, n);
			}
			return n;
		}),
	);
}

export type Rect = { r1: number; c1: number; r2: number; c2: number };

export const rectOf = (a: [number, number], b: [number, number]): Rect => ({
	r1: Math.min(a[0], b[0]),
	c1: Math.min(a[1], b[1]),
	r2: Math.max(a[0], b[0]),
	c2: Math.max(a[1], b[1]),
});

/** The rectangle grown until it cuts through no merged cell. */
export function closeRect(grid: Grid, rect: Rect): Rect {
	let { r1, c1, r2, c2 } = rect;
	for (let again = true; again; ) {
		again = false;
		for (let r = 0; r < grid.length; r++) {
			for (let c = 0; c < (grid[r]?.length ?? 0); c++) {
				const cell = grid[r]?.[c];
				const inside = r >= r1 && r <= r2 && c >= c1 && c <= c2;
				if (!inside) continue;
				for (let rr = 0; rr < grid.length; rr++) {
					for (let cc = 0; cc < (grid[rr]?.length ?? 0); cc++) {
						if (grid[rr]?.[cc] !== cell) continue;
						if (rr < r1 || rr > r2 || cc < c1 || cc > c2) again = true;
						r1 = Math.min(r1, rr);
						r2 = Math.max(r2, rr);
						c1 = Math.min(c1, cc);
						c2 = Math.max(c2, cc);
					}
				}
			}
		}
	}
	return { r1, c1, r2, c2 };
}

const each = (rect: Rect, fn: (r: number, c: number) => void) => {
	for (let r = rect.r1; r <= rect.r2; r++)
		for (let c = rect.c1; c <= rect.c2; c++) fn(r, c);
};

/** The cells in a rectangle become one cell, holding their text in turn. */
export function merge(grid: Grid, selection: Rect): Grid {
	const g = copy(grid);
	const rect = closeRect(g, selection);
	const first = g[rect.r1]?.[rect.c1] as TableCell;
	const bodies: string[] = [];
	const seen = new Set<TableCell>();
	each(rect, (r, c) => {
		const cell = g[r]?.[c] as TableCell;
		if (seen.has(cell)) return;
		seen.add(cell);
		if (cell.body.trim() !== "") bodies.push(cell.body.trim());
	});
	first.body = bodies.join("\n\n");
	each(rect, (r, c) => {
		(g[r] as TableCell[])[c] = first;
	});
	return g;
}

/** A merged cell is split into single cells; the first keeps what it held. */
export function split(grid: Grid, r: number, c: number): Grid {
	const g = copy(grid);
	const cell = g[r]?.[c];
	if (!cell) return g;
	let first = true;
	for (const row of g) {
		for (let cc = 0; cc < row.length; cc++) {
			if (row[cc] !== cell) continue;
			if (first) first = false;
			else row[cc] = { ...emptyCell(cell.header), bg: cell.bg };
		}
	}
	return g;
}

export const isMerged = (grid: Grid, r: number, c: number): boolean => {
	const cell = grid[r]?.[c];
	return grid.flat().filter((x) => x === cell).length > 1;
};

/** A row inserted at `at`; a cell that spans across the new row grows by it. */
export function addRow(grid: Grid, at: number): Grid {
	const g = copy(grid);
	const above = g[at - 1];
	const below = g[at];
	const row = (g[0] ?? []).map((_, c) =>
		above?.[c] !== undefined && above[c] === below?.[c]
			? (above[c] as TableCell)
			: emptyCell(),
	);
	g.splice(at, 0, row);
	return g;
}

export function addColumn(grid: Grid, at: number): Grid {
	const g = copy(grid);
	for (const row of g) {
		const left = row[at - 1];
		row.splice(
			at,
			0,
			left !== undefined && left === row[at] ? left : emptyCell(row[0]?.header),
		);
	}
	return g;
}

export function removeRow(grid: Grid, at: number): Grid {
	if (grid.length <= 1) return grid;
	const g = copy(grid);
	g.splice(at, 1);
	return g;
}

export function removeColumn(grid: Grid, at: number): Grid {
	if ((grid[0]?.length ?? 0) <= 1) return grid;
	const g = copy(grid);
	for (const row of g) row.splice(at, 1);
	return g;
}

/** Changes the cells in a rectangle (each merged cell once). */
export function setCells(
	grid: Grid,
	rect: Rect,
	change: Partial<Omit<TableCell, "body" | "colspan" | "rowspan">>,
): Grid {
	const g = copy(grid);
	const done = new Set<TableCell>();
	each(rect, (r, c) => {
		const cell = g[r]?.[c] as TableCell;
		if (!done.has(cell)) Object.assign(cell, change);
		done.add(cell);
	});
	return g;
}

export function setBody(grid: Grid, r: number, c: number, body: string): Grid {
	const g = copy(grid);
	(g[r]?.[c] as TableCell).body = body;
	return g;
}
