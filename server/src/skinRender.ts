import sharp from "sharp";

/** Changes whenever the pose or look changes, so cached pictures are replaced. */
export const BODY_RENDER_VERSION = 1;

const WIDTH = 300;
const HEIGHT = 400;
const SUPER = 2;
const SCALE = 11 * SUPER;
const YAW = (35 * Math.PI) / 180;
const PITCH = (18 * Math.PI) / 180;
const ARM_SWING = (28 * Math.PI) / 180;
const LEG_SWING = (22 * Math.PI) / 180;
const HEAD_YAW = (14 * Math.PI) / 180;

type V3 = [number, number, number];
type FaceName = "top" | "bottom" | "right" | "front" | "left" | "back";

const SHADE: Record<FaceName, number> = {
	top: 1,
	front: 0.9,
	back: 0.75,
	left: 0.68,
	right: 0.68,
	bottom: 0.5,
};

type Box = {
	/** Where the box's texture starts, and its size in skin pixels. */
	tx: number;
	ty: number;
	w: number;
	h: number;
	d: number;
	/** How far the box sticks out past its size (outer layers). */
	grow: number;
	center: V3;
	/** A left limb of an old skin: the right limb's texture, flipped. */
	mirror: boolean;
	/** Outer layers let the background through where they are transparent. */
	overlay: boolean;
	/** Rotation: about the x axis (swing) or the y axis (turn), around `pivot`. */
	pivot: V3;
	swing: number;
	turn: number;
};

type Face = {
	origin: V3;
	u: V3;
	v: V3;
	region: { x: number; y: number; w: number; h: number };
	flip: boolean;
	name: FaceName;
};

function regionOf(b: Box, name: FaceName) {
	const { tx, ty, w, h, d } = b;
	switch (name) {
		case "top":
			return { x: tx + d, y: ty, w, h: d };
		case "bottom":
			return { x: tx + d + w, y: ty, w, h: d };
		case "right":
			return { x: tx, y: ty + d, w: d, h };
		case "front":
			return { x: tx + d, y: ty + d, w, h };
		case "left":
			return { x: tx + d + w, y: ty + d, w: d, h };
		case "back":
			return { x: tx + 2 * d + w, y: ty + d, w, h };
	}
}

function facesOf(b: Box): Face[] {
	const hw = b.w / 2 + b.grow;
	const hh = b.h / 2 + b.grow;
	const hd = b.d / 2 + b.grow;
	const [cx, cy, cz] = b.center;
	const W = hw * 2;
	const H = hh * 2;
	const D = hd * 2;
	const defs: [FaceName, V3, V3, V3][] = [
		["front", [-hw, hh, hd], [W, 0, 0], [0, -H, 0]],
		["back", [hw, hh, -hd], [-W, 0, 0], [0, -H, 0]],
		["right", [-hw, hh, -hd], [0, 0, D], [0, -H, 0]],
		["left", [hw, hh, hd], [0, 0, -D], [0, -H, 0]],
		["top", [-hw, hh, -hd], [W, 0, 0], [0, 0, D]],
		["bottom", [-hw, -hh, hd], [W, 0, 0], [0, 0, -D]],
	];
	const swap: Partial<Record<FaceName, FaceName>> = {
		left: "right",
		right: "left",
	};
	return defs.map(([name, o, u, v]) => ({
		origin: [o[0] + cx, o[1] + cy, o[2] + cz],
		u,
		v,
		region: regionOf(b, b.mirror ? (swap[name] ?? name) : name),
		flip: b.mirror,
		name,
	}));
}

function boxes(slim: boolean, legacy: boolean, hat: boolean): Box[] {
	const armW = slim ? 3 : 4;
	const base = {
		grow: 0,
		mirror: false,
		overlay: false,
		swing: 0,
		turn: 0,
	};
	const body = (x: number, y: number, w: number, h: number, d: number) =>
		({ ...base, tx: x, ty: y, w, h, d }) as const;
	const out: Box[] = [];
	const shoulderR: V3 = [-(4 + armW / 2), 24, 0];
	const shoulderL: V3 = [4 + armW / 2, 24, 0];
	const add = (
		part: ReturnType<typeof body>,
		center: V3,
		extra: Partial<Box> = {},
	) => {
		out.push({
			...part,
			center,
			pivot: [0, 0, 0],
			...extra,
		});
	};
	const headPivot: V3 = [0, 24, 0];
	add(body(0, 0, 8, 8, 8), [0, 28, 0], { pivot: headPivot, turn: HEAD_YAW });
	if (hat)
		add(body(32, 0, 8, 8, 8), [0, 28, 0], {
			pivot: headPivot,
			turn: HEAD_YAW,
			grow: 0.5,
			overlay: true,
		});
	add(body(16, 16, 8, 12, 4), [0, 18, 0]);
	add(body(40, 16, armW, 12, 4), [shoulderR[0], 18, 0], {
		pivot: shoulderR,
		swing: ARM_SWING,
	});
	add(body(0, 16, 4, 12, 4), [-2, 6, 0], {
		pivot: [-2, 12, 0],
		swing: -LEG_SWING,
	});
	if (legacy) {
		add(body(40, 16, armW, 12, 4), [shoulderL[0], 18, 0], {
			pivot: shoulderL,
			swing: -ARM_SWING,
			mirror: true,
		});
		add(body(0, 16, 4, 12, 4), [2, 6, 0], {
			pivot: [2, 12, 0],
			swing: LEG_SWING,
			mirror: true,
		});
		return out;
	}
	add(body(32, 48, armW, 12, 4), [shoulderL[0], 18, 0], {
		pivot: shoulderL,
		swing: -ARM_SWING,
	});
	add(body(16, 48, 4, 12, 4), [2, 6, 0], {
		pivot: [2, 12, 0],
		swing: LEG_SWING,
	});
	const over = { grow: 0.25, overlay: true };
	add(body(16, 32, 8, 12, 4), [0, 18, 0], over);
	add(body(40, 32, armW, 12, 4), [shoulderR[0], 18, 0], {
		...over,
		pivot: shoulderR,
		swing: ARM_SWING,
	});
	add(body(48, 48, armW, 12, 4), [shoulderL[0], 18, 0], {
		...over,
		pivot: shoulderL,
		swing: -ARM_SWING,
	});
	add(body(0, 32, 4, 12, 4), [-2, 6, 0], {
		...over,
		pivot: [-2, 12, 0],
		swing: -LEG_SWING,
	});
	add(body(0, 48, 4, 12, 4), [2, 6, 0], {
		...over,
		pivot: [2, 12, 0],
		swing: LEG_SWING,
	});
	return out;
}

/** The point after the box's own rotation, then the view's. */
function project(p: V3, b: Box): V3 {
	let [x, y, z] = p;
	const [px, py, pz] = b.pivot;
	if (b.swing !== 0) {
		const c = Math.cos(b.swing);
		const s = Math.sin(b.swing);
		const dy = y - py;
		const dz = z - pz;
		y = py + dy * c - dz * s;
		z = pz + dy * s + dz * c;
	}
	if (b.turn !== 0) {
		const c = Math.cos(b.turn);
		const s = Math.sin(b.turn);
		const dx = x - px;
		const dz = z - pz;
		x = px + dx * c + dz * s;
		z = pz - dx * s + dz * c;
	}
	const cy = Math.cos(YAW);
	const sy = Math.sin(YAW);
	const x1 = x * cy + z * sy;
	const z1 = -x * sy + z * cy;
	const cp = Math.cos(PITCH);
	const sp = Math.sin(PITCH);
	return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
}

/**
 * A skin (64x64, or 64x32 from before 1.8) as a standing figure seen from the front and the side,
 * with arms and legs swinging, on a transparent background. Drawn here pixel by pixel: every
 * pixel of the skin stays a sharp square, only the outline is smoothed.
 */
export async function renderBody(skin: Buffer, slim: boolean): Promise<Buffer> {
	const decoded = await sharp(skin)
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const { width, height } = decoded.info;
	if (width !== 64 || (height !== 64 && height !== 32))
		throw new Error(`unexpected skin size ${width}x${height}`);
	const tex = decoded.data;
	const legacy = height === 32;

	let hat = true;
	if (legacy) {
		// Some old skins fill the hat area with an opaque colour; Minecraft then ignores it.
		hat = false;
		for (let y = 8; y < 16 && !hat; y++)
			for (let x = 40; x < 48; x++)
				if (tex[(y * 64 + x) * 4 + 3] !== 255) {
					hat = true;
					break;
				}
	}

	const W = WIDTH * SUPER;
	const H = HEIGHT * SUPER;
	const color = new Uint8Array(W * H * 4);
	const depth = new Float32Array(W * H).fill(-Infinity);
	const cx = W / 2;
	const cy = H / 2 + 0.5 * SCALE;
	const centre = 16;

	for (const box of boxes(slim, legacy, hat)) {
		for (const face of facesOf(box)) {
			const o = project(face.origin, box);
			const pu = project(
				[
					face.origin[0] + face.u[0],
					face.origin[1] + face.u[1],
					face.origin[2] + face.u[2],
				],
				box,
			);
			const pv = project(
				[
					face.origin[0] + face.v[0],
					face.origin[1] + face.v[1],
					face.origin[2] + face.v[2],
				],
				box,
			);
			const au: V3 = [pu[0] - o[0], pu[1] - o[1], pu[2] - o[2]];
			const av: V3 = [pv[0] - o[0], pv[1] - o[1], pv[2] - o[2]];
			// Screen y points down.
			const ux = au[0] * SCALE;
			const uy = -au[1] * SCALE;
			const vx = av[0] * SCALE;
			const vy = -av[1] * SCALE;
			const det = ux * vy - uy * vx;
			// Facing away from the viewer.
			if (det <= 0) continue;
			const ox = cx + o[0] * SCALE;
			const oy = cy - (o[1] - centre) * SCALE;
			const xs = [ox, ox + ux, ox + vx, ox + ux + vx];
			const ys = [oy, oy + uy, oy + vy, oy + uy + vy];
			const x0 = Math.max(0, Math.floor(Math.min(...xs)));
			const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
			const y0 = Math.max(0, Math.floor(Math.min(...ys)));
			const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
			const { region } = face;
			const shade = SHADE[face.name];
			for (let y = y0; y <= y1; y++) {
				for (let x = x0; x <= x1; x++) {
					const dx = x + 0.5 - ox;
					const dy = y + 0.5 - oy;
					const s = (dx * vy - dy * vx) / det;
					const t = (ux * dy - uy * dx) / det;
					if (s < 0 || s >= 1 || t < 0 || t >= 1) continue;
					const z = o[2] + s * au[2] + t * av[2];
					const i = y * W + x;
					if (z <= (depth[i] as number)) continue;
					let tu = Math.floor(s * region.w);
					if (face.flip) tu = region.w - 1 - tu;
					const tv = Math.floor(t * region.h);
					const ti = ((region.y + tv) * 64 + region.x + tu) * 4;
					const alpha = tex[ti + 3] as number;
					if (box.overlay ? alpha < 128 : false) continue;
					depth[i] = z;
					color[i * 4] = Math.round((tex[ti] as number) * shade);
					color[i * 4 + 1] = Math.round((tex[ti + 1] as number) * shade);
					color[i * 4 + 2] = Math.round((tex[ti + 2] as number) * shade);
					color[i * 4 + 3] = 255;
				}
			}
		}
	}

	return sharp(color, { raw: { width: W, height: H, channels: 4 } })
		.resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
		.png()
		.toBuffer();
}
