import { boundsOf, type Pt, pointInPolygon } from "./geometry";
import { polylineLength } from "./smooth";

const segment = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * The page badge that marks a linked feature: a sheet of paper with a dark edge and three lines of
 * text, one pixel per cell. "#" is the edge, "p" the paper and "l" a line of text. It is drawn
 * with rectangles, so it stays sharp at any zoom and pixel ratio.
 */
const PAGE_BADGE_ROWS = [
	"#########",
	"#ppppppp#",
	"#lllllll#",
	"#ppppppp#",
	"#lllllll#",
	"#ppppppp#",
	"#llllppp#",
	"#ppppppp#",
	"#########",
];

export const PAGE_BADGE_W = 9;
export const PAGE_BADGE_H = 9;

export type BadgeTone = "edge" | "paper" | "ink";
export type BadgeRect = { x: number; y: number; w: number; h: number };

const TONE_OF: Record<string, BadgeTone> = {
	"#": "edge",
	p: "paper",
	l: "ink",
};

/** The rectangles of each tone of the page badge, with (0, 0) at its top-left corner. */
export const PAGE_BADGE: Record<BadgeTone, BadgeRect[]> = (() => {
	const out: Record<BadgeTone, BadgeRect[]> = { edge: [], paper: [], ink: [] };
	PAGE_BADGE_ROWS.forEach((row, y) => {
		let x = 0;
		while (x < row.length) {
			const cell = row[x] as string;
			let end = x + 1;
			while (end < row.length && row[end] === cell) end++;
			out[TONE_OF[cell] as BadgeTone].push({ x, y, w: end - x, h: 1 });
			x = end;
		}
	});
	return out;
})();

/** The point halfway along a polyline, by length: where a line's page marker sits. Null for no points. */
export function halfwayAlong(points: readonly Pt[]): Pt | null {
	const first = points[0];
	if (!first) return null;
	const total = polylineLength(points);
	if (total === 0) return first;
	let left = total / 2;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1] as Pt;
		const b = points[i] as Pt;
		const len = segment(a, b);
		if (left <= len) {
			const t = len === 0 ? 0 : left / len;
			return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
		}
		left -= len;
	}
	return points[points.length - 1] as Pt;
}

/**
 * Where a line's or an area's page marker goes. A line: halfway along its longest path. An area:
 * the middle of its bounds when that is inside it, else halfway round its outline. Always on the
 * shape, so the marker says which shape it belongs to.
 */
export function markerPoint(
	type: "line" | "polygon",
	paths: readonly (readonly Pt[])[],
): Pt | null {
	if (type === "line") {
		let longest: readonly Pt[] | null = null;
		let longestLength = -1;
		for (const path of paths) {
			const length = polylineLength(path);
			if (length > longestLength) {
				longest = path;
				longestLength = length;
			}
		}
		return longest ? halfwayAlong(longest) : null;
	}
	const outline = paths[0];
	if (!outline || outline.length === 0) return null;
	const b = boundsOf(outline);
	const middle: Pt = [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2];
	return pointInPolygon(middle[0], middle[1], outline)
		? middle
		: halfwayAlong(outline);
}
