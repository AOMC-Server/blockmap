/** Things of the "On the map" box, grouped by the section of the page they link to. */
export type SectionGroup<T> = {
	/** The section's anchor; null for the whole page. */
	section: string | null;
	items: T[];
};

/**
 * Groups items by the section they name. The whole page (null) comes first, then the sections in
 * `order` (the page's own order), then any others in the order they first appear.
 */
export function groupBySection<T extends { section: string | null }>(
	items: readonly T[],
	order: readonly string[] = [],
): SectionGroup<T>[] {
	const groups = new Map<string | null, T[]>();
	for (const item of items) {
		const list = groups.get(item.section);
		if (list) list.push(item);
		else groups.set(item.section, [item]);
	}
	const rank = (section: string | null): number => {
		if (section === null) return -1;
		const at = order.indexOf(section);
		return at === -1 ? order.length : at;
	};
	return [...groups]
		.map(([section, list]) => ({ section, items: list }))
		.sort((a, b) => rank(a.section) - rank(b.section));
}

/**
 * The centre of some points in whole blocks: the middle of their bounding box, as the server
 * places a feature in a directive. Null when there are no points.
 */
export function centreOf(
	points: readonly (readonly [number, number])[],
): [number, number] | null {
	if (points.length === 0) return null;
	let minX = Number.POSITIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;
	for (const [x, z] of points) {
		minX = Math.min(minX, x);
		minZ = Math.min(minZ, z);
		maxX = Math.max(maxX, x);
		maxZ = Math.max(maxZ, z);
	}
	return [Math.round((minX + maxX) / 2), Math.round((minZ + maxZ) / 2)];
}
