import { VIEWER_PATH } from "@blockmap/shared/legacyLink";
import {
	DEFAULT_DIRECTIVE_COLUMNS,
	DIRECTIVE_COLUMNS,
	type DirectiveColumn,
} from "@blockmap/shared/wikiApi";

/** Asks for a directive's data, as its attributes are written in the markup. */
export type DirectiveLoader = (
	name: string,
	attributes: Record<string, string>,
	signal?: AbortSignal,
) => Promise<unknown>;

/** How long the attributes of a directive must stay as they are before it is asked for again. */
export const DIRECTIVE_DEBOUNCE_MS = 600;

/**
 * A directive's data could not be had: the message to show, and the character the server points
 * at in the attribute, when it does.
 */
export class DirectiveError extends Error {
	readonly at: number | null;

	constructor(message: string, at: number | null = null) {
		super(message);
		this.name = "DirectiveError";
		this.at = at;
	}
}

/** The error of a failed request: the first issue's message and position, else the error's own text. */
export function directiveFailure(
	status: number,
	body: unknown,
): DirectiveError {
	const data: { error?: unknown; issues?: unknown } =
		typeof body === "object" && body !== null ? body : {};
	const issue: { message?: unknown; at?: unknown } | undefined = Array.isArray(
		data.issues,
	)
		? data.issues[0]
		: undefined;
	if (typeof issue?.message === "string")
		return new DirectiveError(
			issue.message,
			typeof issue.at === "number" ? issue.at : null,
		);
	if (typeof data.error === "string") return new DirectiveError(data.error);
	return new DirectiveError(`The server answered ${status}`);
}

/** Identical requests have identical keys, whatever order their attributes were written in. */
export function directiveKey(
	name: string,
	attributes: Readonly<Record<string, string>>,
): string {
	const sorted = Object.keys(attributes)
		.sort()
		.map((key) => [key, attributes[key] ?? ""]);
	return JSON.stringify([name, sorted]);
}

/** The request a key was made from. */
export function parseDirectiveKey(key: string): {
	name: string;
	attributes: Record<string, string>;
} {
	const [name, entries] = JSON.parse(key) as [string, [string, string][]];
	return { name, attributes: Object.fromEntries(entries) };
}

type Entry = {
	promise: Promise<unknown>;
	controller: AbortController;
	/** Callers that still want the answer. */
	users: number;
	settled: boolean;
};

/**
 * Wraps the request function so that identical requests share one answer. An answer is kept for
 * as long as the cache lives (one page view), but a failure is not, so it can be tried again. A
 * request is aborted once every caller that asked for it has aborted its signal before it settled.
 */
export function createDirectiveCache(
	send: (
		name: string,
		attributes: Record<string, string>,
		signal: AbortSignal,
	) => Promise<unknown>,
): DirectiveLoader {
	const entries = new Map<string, Entry>();
	return (name, attributes, signal) => {
		const key = directiveKey(name, attributes);
		let entry = entries.get(key);
		if (!entry) {
			const controller = new AbortController();
			const made: Entry = {
				promise: Promise.resolve(),
				controller,
				users: 0,
				settled: false,
			};
			made.promise = new Promise((resolve) =>
				resolve(send(name, attributes, controller.signal)),
			).then(
				(data) => {
					made.settled = true;
					return data;
				},
				(error: unknown) => {
					made.settled = true;
					if (entries.get(key) === made) entries.delete(key);
					throw error;
				},
			);
			entries.set(key, made);
			entry = made;
		}
		const shared = entry;
		shared.users++;
		let left = false;
		const leave = () => {
			if (left) return;
			left = true;
			shared.users--;
			if (shared.users === 0 && !shared.settled) {
				if (entries.get(key) === shared) entries.delete(key);
				shared.controller.abort();
			}
		};
		signal?.addEventListener("abort", leave, { once: true });
		if (signal?.aborted) leave();
		return shared.promise;
	};
}

/** The columns a `columns` attribute names, in the order written: unknown ones and repeats are skipped. */
export function parseColumns(text: string | undefined): DirectiveColumn[] {
	const out: DirectiveColumn[] = [];
	for (const word of (text ?? "").split(",")) {
		const column = word.trim() as DirectiveColumn;
		if (
			(DIRECTIVE_COLUMNS as readonly string[]).includes(column) &&
			!out.includes(column)
		)
			out.push(column);
	}
	return out.length > 0 ? out : [...DEFAULT_DIRECTIVE_COLUMNS];
}

/**
 * The map filter for the features that link to a page. A title with a double quote can't be
 * quoted in the filter language, so there is no filter for it (null).
 */
export function pageFilter(slug: string): string | null {
	return slug.includes('"') ? null : `page:"${slug}"`;
}

/** The map, showing the features a filter matches (in a dimension, if one is named). */
export function filterMapUrl(filter: string | undefined, dimension?: string) {
	const query = new URLSearchParams();
	if (dimension) query.set("dim", dimension);
	if (filter?.trim()) query.set("filter", filter);
	const text = query.toString();
	return text === "" ? VIEWER_PATH : `${VIEWER_PATH}?${text}`;
}

/** The map in a dimension, showing only one layer. */
export function layerMapUrl(dimension: string, layerId: number) {
	const query = new URLSearchParams({
		dim: dimension,
		layers: String(layerId),
	});
	return `${VIEWER_PATH}?${query}`;
}

/** The description of a map picture for people who can't see it. */
export function mapAltText(filter: string | undefined): string {
	return filter?.trim()
		? `Map of the features matching “${filter.trim()}”`
		: "Map of all features";
}
