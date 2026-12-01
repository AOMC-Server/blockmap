/**
 * Page filters: the map filter's term syntax over the properties of wiki pages.
 *
 * Terms are separated by spaces and must all match; `-` in front of a term means not.
 * A term is a word or "quoted phrase" (searched in the page's title and text), `key:value`
 * (a property of the page; `a,b` for any of several values, quotes for values with spaces),
 * or `has:key` (the page has that property at all). `tag:` is short for `tags:`.
 * Values compare ignoring case. There is no OR, AND or brackets.
 */
import { MAX_FILTER_LENGTH } from "./schemas";

export type PageFilterTerm = {
	neg: boolean;
	/** The property (`has` for `has:key`); null for a word. */
	field: string | null;
	/** The words, phrase or values as written, without quotes; `has:` values are lowercase. */
	values: string[];
	/** Where the term is in the text, `-` included. */
	start: number;
	end: number;
};

export type PageFilterParse =
	| { ok: true; terms: PageFilterTerm[] }
	/** `at` is the character index where the problem is. */
	| { ok: false; error: string; at: number };

const SPACE = /\s/;
const FIELD_START = /^([^\s:<>"]+):/;
const ALIASES: Record<string, string> = { tag: "tags" };
const NO_BRACKETS =
	"There are no brackets: list alternatives in one field with a comma (tags:a,b), and put - in front of a term to leave it out.";

class FilterError extends Error {
	at: number;
	constructor(message: string, at: number) {
		super(message);
		this.at = at;
	}
}

const fail = (message: string, at: number): never => {
	throw new FilterError(message, at);
};

function tokenize(text: string): { start: number; end: number }[] {
	const out: { start: number; end: number }[] = [];
	let i = 0;
	while (i < text.length) {
		if (SPACE.test(text[i] as string)) {
			i++;
			continue;
		}
		const start = i;
		while (i < text.length && !SPACE.test(text[i] as string)) {
			const c = text[i];
			if (c === '"') {
				const close = text.indexOf('"', i + 1);
				if (close < 0) return fail("Missing closing quote", i);
				i = close + 1;
			} else if (c === "(" || c === ")") {
				return fail(NO_BRACKETS, i);
			} else {
				i++;
			}
		}
		out.push({ start, end: i });
	}
	return out;
}

/** The text in [from, to) cut at commas outside quotes, with the quotes removed. */
function splitValues(text: string, from: number, to: number) {
	const out: { text: string; at: number }[] = [];
	let value = "";
	let at = from;
	let quoted = false;
	for (let i = from; i < to; i++) {
		const c = text[i] as string;
		if (c === '"') quoted = !quoted;
		else if (c === "," && !quoted) {
			out.push({ text: value, at });
			value = "";
			at = i + 1;
		} else value += c;
	}
	out.push({ text: value, at });
	return out;
}

function parseTerm(
	text: string,
	token: { start: number; end: number },
): PageFilterTerm {
	const { start, end } = token;
	if (end - start === 1 && text[start] === "-")
		return fail("Put a term after “-”, like -tags:draft", start);
	const neg = text[start] === "-";
	const from = start + (neg ? 1 : 0);
	const body = text.slice(from, end);
	const head = FIELD_START.exec(body);
	if (!head) {
		const word = body.replaceAll('"', "");
		if (word.trim() === "")
			return fail(
				"Empty quotes: put a word between them, or remove them",
				from,
			);
		return { neg, field: null, values: [word], start, end };
	}
	const written = (head[1] as string).toLowerCase();
	const field = ALIASES[written] ?? written;
	const valueAt = from + (head[0] as string).length;
	const values = splitValues(text, valueAt, end);
	for (const v of values)
		if (v.text.trim() === "") fail(`Missing value after “${head[1]}:”`, v.at);
	return {
		neg,
		field,
		values: values.map((v) =>
			field === "has" ? v.text.trim().toLowerCase() : v.text,
		),
		start,
		end,
	};
}

/** Parses a page filter text. Never throws. An empty text has no terms. */
export function parsePageFilter(text: string): PageFilterParse {
	if (text.length > MAX_FILTER_LENGTH)
		return {
			ok: false,
			error: `Too long: at most ${MAX_FILTER_LENGTH} characters`,
			at: MAX_FILTER_LENGTH,
		};
	try {
		return {
			ok: true,
			terms: tokenize(text).map((token) => parseTerm(text, token)),
		};
	} catch (e) {
		if (e instanceof FilterError)
			return { ok: false, error: e.message, at: e.at };
		return { ok: false, error: "Cannot read this filter", at: 0 };
	}
}
