/**
 * Coloured names in the QuickText format of Patbox's Placeholder API
 * (https://placeholders.pb4.eu/user/quicktext/), limited to colours and gradients:
 *
 *   <red>…</red>, <color #AABBCC>…, <c gold>…, <color value:#AABBCC>…
 *   <gradient #ff0000 #0000ff>…, <gr red gold blue>…, <gradient type:hard …>, <gradient type:hvs …>
 *   <hard_gradient …>…, <hgr …>…, <rainbow>…, <rb 0.5 1 0.2>…, <rainbow f:2 s:0.8 o:0.1>…
 *   </red> closes the last tag of its kind, </> the last tag opened, </*> all of them; tags left open
 *   end with the text. \< is a plain <. Any other tag (bold, click, hover…) is plain text.
 *
 * Gradients colour each character (emoji and other clusters count as one). Pure; shared by the
 * server (checks) and the web app (drawing).
 */

export type ColoredRun = {
	text: string;
	/** `#rrggbb`, or null for the default colour. */
	color: string | null;
};

/** The vanilla colour names and their colours. */
export const NAMED_COLORS: Readonly<Record<string, string>> = {
	black: "#000000",
	dark_blue: "#0000aa",
	dark_green: "#00aa00",
	dark_aqua: "#00aaaa",
	dark_red: "#aa0000",
	dark_purple: "#aa00aa",
	gold: "#ffaa00",
	gray: "#aaaaaa",
	dark_gray: "#555555",
	blue: "#5555ff",
	green: "#55ff55",
	aqua: "#55ffff",
	red: "#ff5555",
	light_purple: "#ff55ff",
	yellow: "#ffff55",
	white: "#ffffff",
};

/** How long the source of a nickname may be, and how many characters it may show. */
export const MAX_NICKNAME_SOURCE = 300;
export const MAX_NICKNAME_LENGTH = 48;

type Rgb = [number, number, number];

/** Paints each character of the text it covers. */
type Painter = (index: number, count: number) => Rgb;

type Open =
	| { kind: "color"; name: string; color: string }
	| { kind: "gradient"; name: string; painter: Painter; start: number };

const COLOR_TAGS = new Set(["color", "c"]);
const GRADIENT_TAGS = new Set(["gradient", "gr"]);
const HARD_GRADIENT_TAGS = new Set(["hard_gradient", "hgr"]);
const RAINBOW_TAGS = new Set(["rainbow", "rb"]);

/** `#rgb`, `#rrggbb` or a colour name, as `#rrggbb`; null when it is neither. */
export function parseColor(value: string): string | null {
	const v = value.trim().toLowerCase();
	if (v in NAMED_COLORS) return NAMED_COLORS[v] ?? null;
	const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/.exec(v);
	if (!hex) return null;
	const h = hex[1] ?? "";
	return h.length === 3
		? `#${h
				.split("")
				.map((c) => c + c)
				.join("")}`
		: `#${h}`;
}

/** The arguments of a tag: in order, and `key:value` ones by key. Quotes group words. */
function tagArguments(text: string): {
	ordered: string[];
	named: Map<string, string>;
} {
	const ordered: string[] = [];
	const named = new Map<string, string>();
	const re =
		/(?:([a-z_]+):)?(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`|(\S+))/gi;
	for (const m of text.matchAll(re)) {
		const value = (m[2] ?? m[3] ?? m[4] ?? m[5] ?? "").replace(/\\(.)/g, "$1");
		if (m[1] !== undefined) named.set(m[1].toLowerCase(), value);
		else ordered.push(value);
	}
	return { ordered, named };
}

const hexToRgb = (hex: string): Rgb => [
	Number.parseInt(hex.slice(1, 3), 16),
	Number.parseInt(hex.slice(3, 5), 16),
	Number.parseInt(hex.slice(5, 7), 16),
];

const clamp255 = (n: number) => Math.min(255, Math.max(0, Math.round(n)));
const rgbToHex = ([r, g, b]: Rgb) =>
	`#${[r, g, b].map((n) => clamp255(n).toString(16).padStart(2, "0")).join("")}`;

// sRGB <-> OKLab, for gradients that look even (the format's default).
const toLinear = (c: number) => {
	const x = c / 255;
	return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (x: number) =>
	255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

function toOklab([r8, g8, b8]: Rgb): Rgb {
	const [r, g, b] = [toLinear(r8), toLinear(g8), toLinear(b8)];
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}

function fromOklab([L, a, b]: Rgb): Rgb {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	];
}

function hsvToRgb(h: number, s: number, v: number): Rgb {
	const hue = ((h % 1) + 1) % 1;
	const i = Math.floor(hue * 6);
	const f = hue * 6 - i;
	const p = v * (1 - s);
	const q = v * (1 - f * s);
	const t = v * (1 - (1 - f) * s);
	const [r, g, b] = [
		[v, t, p],
		[q, v, p],
		[p, v, t],
		[p, q, v],
		[t, p, v],
		[v, p, q],
	][i % 6] as Rgb;
	return [r * 255, g * 255, b * 255];
}

function rgbToHsv([r8, g8, b8]: Rgb): Rgb {
	const [r, g, b] = [r8 / 255, g8 / 255, b8 / 255];
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	let h = 0;
	if (d !== 0) {
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h /= 6;
	}
	return [(h + 1) % 1, max === 0 ? 0 : d / max, max];
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A gradient through the colours, over the characters it covers. */
function gradient(colors: Rgb[], type: "oklab" | "hvs" | "hard"): Painter {
	return (index, count) => {
		if (colors.length === 1) return colors[0] as Rgb;
		const at = count <= 1 ? 0 : index / (count - 1);
		if (type === "hard") {
			const step = Math.min(
				colors.length - 1,
				Math.floor((index * colors.length) / Math.max(count, 1)),
			);
			return colors[step] as Rgb;
		}
		const span = at * (colors.length - 1);
		const i = Math.min(Math.floor(span), colors.length - 2);
		const t = span - i;
		const a = colors[i] as Rgb;
		const b = colors[i + 1] as Rgb;
		if (type === "hvs") {
			const [h1, s1, v1] = rgbToHsv(a);
			const [h2, s2, v2] = rgbToHsv(b);
			let dh = h2 - h1;
			if (dh > 0.5) dh -= 1;
			if (dh < -0.5) dh += 1;
			return hsvToRgb(h1 + dh * t, mix(s1, s2, t), mix(v1, v2, t));
		}
		const [l1, a1, b1] = toOklab(a);
		const [l2, a2, b2] = toOklab(b);
		return fromOklab([mix(l1, l2, t), mix(a1, a2, t), mix(b1, b2, t)]);
	};
}

/** The colours a gradient tag names; null when one is not a colour or there are none. */
function gradientColors(values: string[]): Rgb[] | null {
	const out: Rgb[] = [];
	for (const v of values) {
		const c = parseColor(v);
		if (!c) return null;
		out.push(hexToRgb(c));
	}
	return out.length > 0 ? out : null;
}

const number01 = (value: string | undefined, fallback: number) => {
	if (value === undefined) return fallback;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
};

/** What a tag opens, or null when it is not a colour or gradient tag (then it is plain text). */
function openTag(inner: string, start: number): Open | null {
	const m = /^([a-z_]+)(?:\s+([\s\S]*))?$/i.exec(inner.trim());
	if (!m) return null;
	const name = (m[1] ?? "").toLowerCase();
	const args = tagArguments(m[2] ?? "");
	if (name in NAMED_COLORS && !m[2])
		return { kind: "color", name, color: NAMED_COLORS[name] as string };
	if (COLOR_TAGS.has(name)) {
		const value = args.named.get("value") ?? args.ordered[0];
		const color = value === undefined ? null : parseColor(value);
		return color ? { kind: "color", name, color } : null;
	}
	if (GRADIENT_TAGS.has(name) || HARD_GRADIENT_TAGS.has(name)) {
		const typeName = HARD_GRADIENT_TAGS.has(name)
			? "hard"
			: (args.named.get("type") ?? "oklab").toLowerCase();
		if (typeName !== "oklab" && typeName !== "hvs" && typeName !== "hard")
			return null;
		const colors = gradientColors(args.ordered);
		if (!colors) return null;
		return {
			kind: "gradient",
			name,
			painter: gradient(colors, typeName),
			start,
		};
	}
	if (RAINBOW_TAGS.has(name)) {
		const f = number01(args.named.get("f") ?? args.ordered[0], 1);
		const s = number01(args.named.get("s") ?? args.ordered[1], 1);
		const o = number01(args.named.get("o") ?? args.ordered[2], 0);
		if (f === null || s === null || o === null) return null;
		return {
			kind: "gradient",
			name,
			painter: (index, count) =>
				hsvToRgb(o + (index / Math.max(count, 1)) * f, s, 1),
			start,
		};
	}
	return null;
}

/** Tags that close the same kind of tag: `</c>` closes a `<color>`, `</gr>` a `<gradient>`. */
function sameKind(open: string, close: string): boolean {
	if (open === close) return true;
	for (const group of [
		COLOR_TAGS,
		GRADIENT_TAGS,
		HARD_GRADIENT_TAGS,
		RAINBOW_TAGS,
	])
		if (group.has(open) && group.has(close)) return true;
	return false;
}

/** Splits text into user-perceived characters, so an emoji keeps its parts together. */
function characters(text: string): string[] {
	const Segmenter = (
		Intl as unknown as {
			Segmenter?: new (
				l?: string,
				o?: { granularity: "grapheme" },
			) => { segment(t: string): Iterable<{ segment: string }> };
		}
	).Segmenter;
	if (Segmenter)
		return [
			...new Segmenter(undefined, { granularity: "grapheme" }).segment(text),
		].map((s) => s.segment);
	return [...text];
}

type Char = { text: string; color: string | null; gradients: Open[] };

/** A nickname in the format, as runs of text and colour. */
export function parseQuickText(source: string): ColoredRun[] {
	const stack: Open[] = [];
	const chars: Char[] = [];
	// Each gradient paints over the characters it covers once it is closed (or the text ends).
	const painted: { open: Extract<Open, { kind: "gradient" }>; end: number }[] =
		[];
	let i = 0;
	let text = "";
	const flushText = () => {
		if (text === "") return;
		const top = [...stack].reverse().find((o) => o.kind === "color");
		const color = top?.kind === "color" ? top.color : null;
		for (const c of characters(text))
			chars.push({ text: c, color, gradients: [...stack] });
		text = "";
	};
	while (i < source.length) {
		const ch = source[i] as string;
		if (ch === "\\" && source[i + 1] === "<") {
			text += "<";
			i += 2;
			continue;
		}
		if (ch === "<") {
			const end = source.indexOf(">", i + 1);
			if (end > i) {
				const inner = source.slice(i + 1, end);
				if (inner.startsWith("/")) {
					const name = inner.slice(1).trim().toLowerCase();
					let index = -1;
					if (name === "*") index = stack.length > 0 ? 0 : -1;
					else if (name === "") index = stack.length - 1;
					else
						for (let k = stack.length - 1; k >= 0; k--)
							if (sameKind(stack[k]?.name ?? "", name)) {
								index = k;
								break;
							}
					if (index >= 0) {
						flushText();
						const closed = stack.splice(index);
						for (const o of closed)
							if (o.kind === "gradient")
								painted.push({ open: o, end: chars.length });
						i = end + 1;
						continue;
					}
				} else {
					flushText();
					const open = openTag(inner, chars.length);
					if (open) {
						stack.push(open);
						i = end + 1;
						continue;
					}
				}
			}
		}
		text += ch;
		i++;
	}
	flushText();
	// Tags left open end with the text.
	for (const o of stack.splice(0).reverse())
		if (o.kind === "gradient") painted.push({ open: o, end: chars.length });

	// Gradients paint the characters they cover; an inner one or a colour inside wins.
	const colors: (string | null)[] = chars.map((c) => c.color);
	const depth: number[] = chars.map(() => -1);
	for (const { open, end } of painted) {
		const count = end - open.start;
		for (let k = open.start; k < end; k++) {
			const c = chars[k] as Char;
			const level = c.gradients.indexOf(open);
			// A colour opened inside the gradient is nearer than it.
			const colourInside = c.gradients
				.slice(level + 1)
				.some((o) => o.kind === "color");
			if (colourInside || level < (depth[k] ?? -1)) continue;
			depth[k] = level;
			colors[k] = rgbToHex(open.painter(k - open.start, count));
		}
	}

	const runs: ColoredRun[] = [];
	chars.forEach((c, k) => {
		const color = colors[k] ?? null;
		const last = runs.at(-1);
		if (last && last.color === color) last.text += c.text;
		else runs.push({ text: c.text, color });
	});
	return runs;
}

/** The text a nickname shows, without its tags. */
export const quickTextPlain = (source: string): string =>
	parseQuickText(source)
		.map((r) => r.text)
		.join("");

/** Why a nickname can't be used, or null if it can. */
export function nicknameError(source: string): string | null {
	if (source.length > MAX_NICKNAME_SOURCE)
		return `The nickname with its colours is longer than ${MAX_NICKNAME_SOURCE} characters.`;
	if (/[\p{Cc}]/u.test(source))
		return "The nickname can't contain line breaks or control characters.";
	const plain = quickTextPlain(source).trim();
	if (plain === "") return "The nickname shows no text.";
	if (characters(plain).length > MAX_NICKNAME_LENGTH)
		return `The nickname is longer than ${MAX_NICKNAME_LENGTH} characters.`;
	return null;
}
