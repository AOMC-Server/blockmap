import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { blockToScreen, type View } from "@blockmap/shared/view";
import { FeatureLayer, type RenderLayer } from "./featureLayer";
import { distToPolyline, type Pt } from "./geometry";
import { markerPoint, PAGE_BADGE } from "./pageMarkers";
import { smoothShape } from "./smooth";

const size = { width: 1000, height: 700 };
const view: View = { centerX: 0, centerZ: 250, zoom: 0 };

const layer: RenderLayer = {
	id: 1,
	color: "red",
	features: [
		{
			id: 1,
			layerId: 1,
			type: "line",
			name: "Road",
			popup: "",
			color: null,
			geometry: [
				[-300, 100],
				[-200, 180],
				[-100, 150],
				[100, 300],
			],
		},
		{
			id: 2,
			layerId: 1,
			type: "polygon",
			name: "Town",
			popup: "",
			color: "purple",
			geometry: [
				[150, 100],
				[300, 120],
				[320, 230],
				[180, 260],
			],
		},
	],
};

function makeLayer() {
	const l = new FeatureLayer(() => {});
	l.setFeatures([layer]);
	return l;
}

const name = (hit: ReturnType<FeatureLayer["hitTest"]>) =>
	hit?.kind === "feature" ? hit.feature.name : hit;

describe("FeatureLayer.hitTest", () => {
	test("lines are hit within a few pixels, and not further away", () => {
		const l = makeLayer();
		// Block (-250, 140) is the middle of the first segment; screen = block - centre + half size.
		expect(name(l.hitTest(view, size, 250 + 0.5, 240 + 0.5))).toBe("Road");
		expect(name(l.hitTest(view, size, 250, 245))).toBe("Road");
		expect(l.hitTest(view, size, 250, 270)).toBeNull();
	});

	test("polygons are hit inside and on their edge", () => {
		const l = makeLayer();
		expect(name(l.hitTest(view, size, 740, 280))).toBe("Town");
		expect(name(l.hitTest(view, size, 651, 200))).toBe("Town");
		expect(l.hitTest(view, size, 900, 600)).toBeNull();
	});

	test("tolerance is in screen pixels, so zooming out widens it in blocks", () => {
		const l = makeLayer();
		const far: View = { centerX: 0, centerZ: 250, zoom: 3 };
		// At zoom 3 one pixel is 8 blocks; the first segment's midpoint is at screen (500-250/8, 350-110/8).
		const x = 500 - 250 / 8;
		const y = 350 - 110 / 8;
		expect(name(l.hitTest(far, size, x, y + 5))).toBe("Road");
	});

	test("every path of a branching line is hit", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{
				id: 1,
				color: "red",
				features: [
					{
						id: 3,
						layerId: 1,
						type: "line",
						name: "Junction",
						popup: "",
						color: null,
						geometry: [
							[
								[-100, 0],
								[100, 0],
							],
							[
								[0, 0],
								[0, 100],
							],
						],
					},
				],
			},
		]);
		const v: View = { centerX: 0, centerZ: 0, zoom: 0 };
		expect(name(l.hitTest(v, size, 450.5, 350.5))).toBe("Junction");
		expect(name(l.hitTest(v, size, 500.5, 400.5))).toBe("Junction");
		expect(l.hitTest(v, size, 450.5, 400.5)).toBeNull();
	});
});

describe("FeatureLayer hit order", () => {
	const feature = (
		id: number,
		type: "line" | "polygon",
		geometry: [number, number][],
	) => ({
		id,
		layerId: 1,
		type,
		name: `f${id}`,
		popup: "",
		color: null,
		geometry,
	});

	test("a line wins over a polygon edge it shares a pixel with, whatever their order", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{
				id: 1,
				color: "red",
				features: [
					feature(1, "line", [
						[-50, 0],
						[50, 0],
					]),
					// Added after the line, but drawn below it.
					feature(2, "polygon", [
						[-50, 0],
						[50, 0],
						[50, 100],
						[-50, 100],
					]),
				],
			},
		]);
		const v: View = { centerX: 0, centerZ: 0, zoom: 0 };
		expect(name(l.hitTest(v, size, 500.5, 350.5 + 2))).toBe("f1");
	});

	test("the smaller polygon on top is hit inside, the bigger one on its edge", () => {
		const l = new FeatureLayer(() => {});
		const square = (id: number, min: number, max: number) =>
			feature(id, "polygon", [
				[min, min],
				[max, min],
				[max, max],
				[min, max],
			]);
		l.setFeatures([
			{
				id: 1,
				color: "red",
				features: [square(1, -100, 100), square(2, -20, 20)],
			},
		]);
		const v: View = { centerX: 0, centerZ: 0, zoom: 0 };
		expect(name(l.hitTest(v, size, 500.5, 350.5))).toBe("f2");
		expect(name(l.hitTest(v, size, 500.5 - 100, 350.5))).toBe("f1");
	});
});

describe("FeatureLayer.draw", () => {
	test("a cluster present in both crossfaded levels is drawn and hit-tested once", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{
				id: 1,
				color: "red",
				features: [
					{ x: 0, z: 0 },
					{ x: 1, z: 0 },
				].map(({ x, z }, i) => ({
					id: i + 1,
					layerId: 1,
					type: "pin" as const,
					name: `p${i}`,
					popup: "",
					color: null,
					geometry: [x, z],
				})),
			},
		]);
		let labels = 0;
		const ctx = new Proxy(
			{},
			{
				get: (_t, prop) =>
					prop === "fillText"
						? () => labels++
						: prop === "measureText"
							? () => ({ width: 0 })
							: () => {},
				set: () => true,
			},
		) as unknown as CanvasRenderingContext2D;
		// Zoom 0.25 sits in the middle of a crossfade between two cluster levels.
		const v: View = { centerX: 0, centerZ: 0, zoom: 0.25 };
		l.draw(ctx, v, size);
		expect(labels).toBe(1);
		const hit = l.hitTest(v, size, 500.5, 350.5);
		expect(hit?.kind).toBe("cluster");
	});
});

describe("FeatureLayer styles", () => {
	const v: View = { centerX: 0, centerZ: 0, zoom: 0 };
	const line = (id: number, style: object | null) => ({
		id,
		layerId: 1,
		type: "line" as const,
		name: `line${id}`,
		popup: "",
		color: null,
		style,
		geometry: [
			[-100, 0],
			[100, 0],
		],
	});
	const area = (style: object | null) => ({
		id: 9,
		layerId: 1,
		type: "polygon" as const,
		name: "Area",
		popup: "",
		color: null,
		style,
		geometry: [
			[-100, -100],
			[100, -100],
			[100, 100],
			[-100, 100],
		],
	});
	const layerOf = (
		...features: ReturnType<typeof line>[] | ReturnType<typeof area>[]
	) => ({ id: 1, color: "red", features }) as RenderLayer;

	test("a thick line is hit from further away", () => {
		const thin = new FeatureLayer(() => {});
		thin.setFeatures([layerOf(line(1, null))]);
		const thick = new FeatureLayer(() => {});
		thick.setFeatures([layerOf(line(1, { width: 10 }))]);
		// Eight pixels off the line: outside the default tolerance (7), inside a 10 px line's (9).
		expect(thin.hitTest(v, size, 500.5, 350.5 + 8)).toBeNull();
		expect(name(thick.hitTest(v, size, 500.5, 350.5 + 8))).toBe("line1");
	});

	test("an area without a fill is only hit on its edge", () => {
		const filled = new FeatureLayer(() => {});
		filled.setFeatures([layerOf(area(null))]);
		const hollow = new FeatureLayer(() => {});
		hollow.setFeatures([layerOf(area({ fill: "none" }))]);
		expect(name(filled.hitTest(v, size, 500, 350))).toBe("Area");
		expect(hollow.hitTest(v, size, 500, 350)).toBeNull();
		expect(name(hollow.hitTest(v, size, 600.5, 350.5))).toBe("Area");
		// A pattern is a fill.
		const striped = new FeatureLayer(() => {});
		striped.setFeatures([layerOf(area({ fill: "stripes" }))]);
		expect(name(striped.hitTest(v, size, 500, 350))).toBe("Area");
	});

	test("the layer's default style applies to its features", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{
				id: 1,
				color: "red",
				style: { width: 10, fill: "none" },
				features: [line(1, null), area(null)],
			} as RenderLayer,
		]);
		// The layer makes lines thick, so a point 8 px off still hits; its areas are hollow.
		expect(name(l.hitTest(v, size, 500.5, 350.5 + 8))).toBe("line1");
		expect(l.hitTest(v, size, 500, 400)).toBeNull();
		// A feature of its own wins over the layer.
		const own = new FeatureLayer(() => {});
		own.setFeatures([
			{
				id: 1,
				color: "red",
				style: { width: 10 },
				features: [line(1, { width: 1 })],
			} as RenderLayer,
		]);
		expect(own.hitTest(v, size, 500.5, 350.5 + 8)).toBeNull();
	});

	test("a smoothed line is hit along its curve, not along its straight segments", () => {
		const geometry = [
			[-400, 0],
			[0, 0],
			[0, 400],
			[400, 400],
		];
		const bend = {
			id: 5,
			layerId: 1,
			type: "line" as const,
			name: "Bend",
			popup: "",
			color: null,
			style: null as object | null,
			geometry,
		};
		const straight = new FeatureLayer(() => {});
		straight.setFeatures([layerOf(bend)]);
		const curvy = new FeatureLayer(() => {});
		curvy.setFeatures([layerOf({ ...bend, style: { curve: "smooth" } })]);
		// Both go through every point.
		for (const l of [straight, curvy]) {
			expect(name(l.hitTest(v, size, 500.5, 350.5))).toBe("Bend");
			expect(name(l.hitTest(v, size, 500.5, 750.5))).toBe("Bend");
		}
		// The point of the curve that is furthest from the straight segments.
		const samples = smoothShape(
			"line",
			[geometry as unknown as Pt[]],
			"smooth",
		).strokes.flatMap((st) => st.samples);
		const off = (p: Pt) =>
			distToPolyline(p[0], p[1], geometry as unknown as Pt[], false);
		const far = samples.reduce((best, p) => (off(p) > off(best) ? p : best));
		expect(off(far)).toBeGreaterThan(10);
		const sx = 500.5 + far[0];
		const sy = 350.5 + far[1];
		expect(name(curvy.hitTest(v, size, sx, sy))).toBe("Bend");
		expect(straight.hitTest(v, size, sx, sy)).toBeNull();
	});

	test("a smoothed area is hit inside its curve", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([layerOf(area({ curve: "smooth" }))]);
		expect(name(l.hitTest(v, size, 500, 350))).toBe("Area");
		expect(l.hitTest(v, size, 900, 700)).toBeNull();
	});

	test("a draft takes the place of the feature it replaces, or is added, and is never under the pointer", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([layerOf(line(1, null))]);
		const layer = { id: 1, color: "red" as const };
		l.setDraft(
			layer,
			{
				...line(-1, null),
				name: "draft",
				geometry: [
					[-100, 80],
					[100, 80],
				],
			},
			1,
		);
		// The saved feature is gone from the map while its draft is shown. The draft itself is only
		// drawn: if the pointer could hit it, it would be drawn as hovered, and thicker, on and off.
		expect(name(l.hitTest(v, size, 500.5, 350.5))).toBeNull();
		expect(name(l.hitTest(v, size, 500.5, 350.5 + 80))).toBeNull();
		l.setDraft(layer, null, null);
		expect(name(l.hitTest(v, size, 500.5, 350.5))).toBe("line1");
		l.setDraft(
			layer,
			{
				...line(-1, null),
				name: "draft",
				geometry: [
					[-100, 80],
					[100, 80],
				],
			},
			null,
		);
		expect(name(l.hitTest(v, size, 500.5, 350.5))).toBe("line1");
		expect(name(l.hitTest(v, size, 500.5, 350.5 + 80))).toBeNull();
	});
});

/** A canvas that records what is drawn: the arcs and rectangles made, and the colours set. */
function recordingContext() {
	const calls: string[] = [];
	const strokes: string[] = [];
	const rects: { fill: string; x: number; y: number; w: number; h: number }[] =
		[];
	let fill = "";
	const ctx = new Proxy(
		{},
		{
			get: (_t, prop) => {
				if (prop === "getTransform") return undefined;
				return (...args: number[]) => {
					calls.push(String(prop));
					if (prop === "fillRect") {
						const [x, y, w, h] = args as [number, number, number, number];
						rects.push({ fill, x, y, w, h });
					}
				};
			},
			set: (_t, prop, value) => {
				if (prop === "strokeStyle") strokes.push(String(value));
				if (prop === "fillStyle") fill = String(value);
				return true;
			},
		},
	) as unknown as CanvasRenderingContext2D;
	return {
		ctx,
		arcs: () => calls.filter((c) => c === "arc").length,
		fills: () => calls.filter((c) => c === "fillRect").length,
		rects,
		strokes,
	};
}

/** The dark edge of the page badge, as drawn. */
const BADGE_EDGE = "#1d160c";

describe("FeatureLayer page markers and highlight", () => {
	const shapes: RenderLayer["features"] = [
		{
			id: 1,
			layerId: 1,
			type: "line",
			name: "Road",
			popup: "",
			color: null,
			geometry: [
				[-300, 100],
				[-200, 180],
				[-100, 150],
				[100, 300],
			],
		},
		{
			id: 2,
			layerId: 1,
			type: "polygon",
			name: "Town",
			popup: "",
			color: "purple",
			geometry: [
				[150, 100],
				[300, 120],
				[320, 230],
				[180, 260],
			],
		},
		{
			id: 3,
			layerId: 1,
			type: "pin",
			name: "Well",
			popup: "",
			color: null,
			geometry: [-50, 50],
		},
	];
	const withLinks = (linked: number[]): RenderLayer => ({
		id: 1,
		color: "red",
		features: shapes.map((f) =>
			linked.includes(f.id) ? { ...f, page: { id: 9 } } : f,
		),
	});

	// Pins are drawn with an icon, which needs the browser's image element.
	let savedImage: typeof Image | undefined;
	beforeAll(() => {
		savedImage = globalThis.Image;
		globalThis.Image = class {
			complete = false;
			naturalWidth = 0;
			onload = null;
			src = "";
		} as unknown as typeof Image;
	});
	afterAll(() => {
		globalThis.Image = savedImage as typeof Image;
	});

	test("a page badge is drawn for each linked line and area in view, and none when hidden", () => {
		// Only a line and an area: a pin's badge is drawn on its icon, which these tests do not load.
		const shapesOnly = (linked: number[]): RenderLayer => ({
			...withLinks(linked),
			features: shapes
				.slice(0, 2)
				.map((f) => (linked.includes(f.id) ? { ...f, page: { id: 9 } } : f)),
		});
		const badgeRects =
			PAGE_BADGE.edge.length + PAGE_BADGE.paper.length + PAGE_BADGE.ink.length;
		const l = new FeatureLayer(() => {});
		l.setFeatures([shapesOnly([1, 2])]);
		const v: View = { centerX: 0, centerZ: 250, zoom: 0 };
		const on = recordingContext();
		l.draw(on.ctx, v, size);
		const off = new FeatureLayer(() => {});
		off.setFeatures([shapesOnly([1, 2])]);
		off.setPageMarkers(false);
		const hidden = recordingContext();
		off.draw(hidden.ctx, v, size);
		expect(on.fills() - hidden.fills()).toBe(2 * badgeRects);
	});

	/** The box that the badge's edge covers, on screen. */
	const badgeBox = (
		rects: { fill: string; x: number; y: number; w: number; h: number }[],
	) => {
		const edge = rects.filter((r) => r.fill === BADGE_EDGE);
		return {
			minX: Math.min(...edge.map((r) => r.x)),
			maxX: Math.max(...edge.map((r) => r.x + r.w)),
			minY: Math.min(...edge.map((r) => r.y)),
			maxY: Math.max(...edge.map((r) => r.y + r.h)),
		};
	};

	test("a line's badge is centred on its label point", () => {
		const line = shapes[0] as RenderLayer["features"][number];
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{ ...withLinks([]), features: [{ ...line, page: { id: 9 } }] },
		]);
		const v: View = { centerX: 0, centerZ: 250, zoom: 0 };
		const rec = recordingContext();
		l.draw(rec.ctx, v, size);
		const [mx, mz] = markerPoint("line", [line.geometry as Pt[]]) as Pt;
		const at = blockToScreen(v, size, mx + 0.5, mz + 0.5);
		const b = badgeBox(rec.rects);
		expect(Math.abs((b.minX + b.maxX) / 2 - at.x)).toBeLessThanOrEqual(1);
		expect(Math.abs((b.minY + b.maxY) / 2 - at.y)).toBeLessThanOrEqual(1);
	});

	test("a pin's badge is on the top-right corner of its icon", () => {
		const pin = shapes[2] as RenderLayer["features"][number];
		const l = new FeatureLayer(() => {});
		l.setFeatures([
			{ ...withLinks([]), features: [{ ...pin, page: { id: 9 } }] },
		]);
		const v: View = { centerX: 0, centerZ: 250, zoom: 0 };
		const rec = recordingContext();
		l.draw(rec.ctx, v, size);
		const at = blockToScreen(v, size, -50 + 0.5, 50 + 0.5);
		const b = badgeBox(rec.rects);
		expect(b.minX).toBeGreaterThan(at.x);
		expect(b.maxX).toBeGreaterThanOrEqual(at.x + 10);
		expect(b.minY).toBeLessThan(at.y - 20);
		expect(b.maxY).toBeLessThanOrEqual(at.y - 12);
	});

	test("markers and the page's glow change how things look, not what can be clicked", () => {
		const plain = new FeatureLayer(() => {});
		plain.setFeatures([withLinks([])]);
		const marked = new FeatureLayer(() => {});
		marked.setFeatures([withLinks([1, 2, 3])]);
		const glowing = new FeatureLayer(() => {});
		glowing.setFeatures([withLinks([1, 2, 3])]);
		glowing.setHighlighted(new Set([1, 2, 3]));
		const v: View = { centerX: 0, centerZ: 250, zoom: 0 };
		plain.draw(recordingContext().ctx, v, size);
		marked.draw(recordingContext().ctx, v, size);
		glowing.draw(recordingContext().ctx, v, size);
		for (let sx = 0; sx < size.width; sx += 23) {
			for (let sy = 0; sy < size.height; sy += 19) {
				const expected = name(plain.hitTest(v, size, sx, sy));
				expect(name(marked.hitTest(v, size, sx, sy))).toBe(expected);
				expect(name(glowing.hitTest(v, size, sx, sy))).toBe(expected);
			}
		}
	});

	test("the features the open page links to get the glow, and lose it when it closes", () => {
		const l = new FeatureLayer(() => {});
		l.setFeatures([withLinks([1])]);
		const v: View = { centerX: 0, centerZ: 250, zoom: 0 };
		const glow = "rgba(255, 232, 102, 0.65)";
		const before = recordingContext();
		l.draw(before.ctx, v, size);
		expect(before.strokes).not.toContain(glow);
		l.setHighlighted(new Set([1]));
		const during = recordingContext();
		l.draw(during.ctx, v, size);
		expect(during.strokes).toContain(glow);
		l.setHighlighted(null);
		const after = recordingContext();
		l.draw(after.ctx, v, size);
		expect(after.strokes).not.toContain(glow);
	});
});
