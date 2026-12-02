/** A place in the text and where the same thing is in the preview, both in px from their tops. */
export type Anchor = { source: number; preview: number };

/**
 * Where the preview scrolls to for the text scrolled to `y`: along straight lines between the
 * anchors (headings, tables), so a part of the page that is much taller in the preview than in
 * the text (a table) does not put the two out of step for the rest of the page.
 */
export function syncedScroll(
	y: number,
	anchors: readonly Anchor[],
	sourceMax: number,
	previewMax: number,
): number {
	const points: Anchor[] = [{ source: 0, preview: 0 }];
	for (const a of [...anchors].sort((p, q) => p.source - q.source)) {
		const last = points.at(-1) as Anchor;
		// Out of order (the preview is a step behind the text) or past the end: left out.
		if (a.source <= last.source || a.preview < last.preview) continue;
		if (a.source >= sourceMax || a.preview > previewMax) continue;
		points.push(a);
	}
	points.push({ source: Math.max(sourceMax, 1), preview: previewMax });
	const i = points.findIndex((p) => p.source >= y);
	if (i <= 0) return 0;
	const a = points[i - 1] as Anchor;
	const b = points[i] as Anchor;
	const t = (y - a.source) / (b.source - a.source || 1);
	return Math.min(
		previewMax,
		Math.max(0, a.preview + t * (b.preview - a.preview)),
	);
}

const MIRRORED = [
	"boxSizing",
	"paddingTop",
	"paddingRight",
	"paddingBottom",
	"paddingLeft",
	"borderTopWidth",
	"borderRightWidth",
	"borderBottomWidth",
	"borderLeftWidth",
	"fontFamily",
	"fontSize",
	"fontWeight",
	"fontStyle",
	"letterSpacing",
	"lineHeight",
	"tabSize",
	"textTransform",
	"wordSpacing",
	"overflowWrap",
	"wordBreak",
] as const;

/**
 * How far down the text box each offset of its text is drawn, in px from the top of its content:
 * measured on a hidden copy laid out the same way, as lines wrap.
 */
export function offsetTops(
	area: HTMLTextAreaElement,
	offsets: readonly number[],
): number[] {
	const style = getComputedStyle(area);
	const mirror = document.createElement("div");
	for (const key of MIRRORED) mirror.style[key] = style[key];
	Object.assign(mirror.style, {
		position: "absolute",
		visibility: "hidden",
		top: "0",
		left: "-99999px",
		width: `${area.offsetWidth}px`,
		whiteSpace: "pre-wrap",
		borderStyle: "solid",
	});
	const text = area.value;
	const order = offsets
		.map((offset, i) => ({ offset: Math.min(offset, text.length), i }))
		.sort((a, b) => a.offset - b.offset);
	const marks: { i: number; span: HTMLSpanElement }[] = [];
	let at = 0;
	for (const { offset, i } of order) {
		mirror.append(text.slice(at, offset));
		const span = document.createElement("span");
		span.textContent = "\u200b";
		mirror.append(span);
		marks.push({ i, span });
		at = offset;
	}
	mirror.append(text.slice(at));
	document.body.append(mirror);
	const tops: number[] = new Array(offsets.length).fill(0);
	for (const { i, span } of marks) tops[i] = span.offsetTop;
	mirror.remove();
	return tops;
}
