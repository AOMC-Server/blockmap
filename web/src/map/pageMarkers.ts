import { boundsOf, type Pt, pointInPolygon } from "./geometry";
import { polylineLength } from "./smooth";

const segment = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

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
