/**
 * The front matter block of a page body: `key: value` lines between `---` lines at its top. It
 * reads and writes the block the way shared/src/wiki/markup.ts reads it (the same key rules, the
 * same end of block), so the properties form and the page agree. Pure.
 */

export type Property = { key: string; value: string };

export type FrontMatter = {
	/** Whether the body starts with a block. */
	present: boolean;
	properties: Property[];
	/** The body after the block (the whole body when there is none). */
	rest: string;
};

const PROPERTY_KEY = /^[a-z0-9_ -]{1,40}$/;

export const normalizeKey = (key: string): string => key.trim().toLowerCase();

/** A value is one line: line breaks become spaces. */
export const cleanValue = (value: string): string =>
	value.replace(/\s*[\r\n]+\s*/g, " ").trim();

export const isPropertyKey = (key: string): boolean =>
	PROPERTY_KEY.test(key) && key !== "__proto__";

/** The properties a block can hold: those whose key is allowed, keys and values normalised. */
export function validProperties(properties: readonly Property[]): Property[] {
	return properties
		.map((p) => ({ key: normalizeKey(p.key), value: cleanValue(p.value) }))
		.filter((p) => isPropertyKey(p.key));
}

export function sameProperties(
	a: readonly Property[],
	b: readonly Property[],
): boolean {
	return (
		a.length === b.length &&
		a.every((p, i) => p.key === b[i]?.key && p.value === b[i]?.value)
	);
}

export function readFrontMatter(body: string): FrontMatter {
	const none: FrontMatter = { present: false, properties: [], rest: body };
	const open = /^---[ \t]*\r?\n/.exec(body);
	if (!open) return none;
	const properties: Property[] = [];
	let pos = open[0].length;
	while (pos <= body.length) {
		const nl = body.indexOf("\n", pos);
		const end = nl === -1 ? body.length : nl;
		const line = body.slice(pos, end).replace(/\r$/, "");
		if (/^---[ \t]*$/.test(line)) {
			return properties.length > 0
				? { present: true, properties, rest: body.slice(end + 1) }
				: none;
		}
		if (line.trim() !== "") {
			const colon = line.indexOf(":");
			if (colon < 0) return none;
			const key = normalizeKey(line.slice(0, colon));
			if (!isPropertyKey(key)) return none;
			properties.push({ key, value: line.slice(colon + 1).trim() });
		}
		if (nl === -1) return none;
		pos = nl + 1;
	}
	return none;
}

/**
 * The body with its block replaced by `properties` (only the valid ones are written). With no
 * valid property the block goes; the rest of the body is kept as it is.
 */
export function writeFrontMatter(
	body: string,
	properties: readonly Property[],
): string {
	const { rest } = readFrontMatter(body);
	const lines = validProperties(properties).map((p) => `${p.key}: ${p.value}`);
	if (lines.length === 0) return rest;
	return `---\n${lines.join("\n")}\n---\n${rest}`;
}
