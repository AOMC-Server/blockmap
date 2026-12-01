import { type AsyncState, useAsync } from "@aomc-server/block-ui/hooks";
import { canEdit, canManage } from "@blockmap/shared/roles";
import type { WikiHome, WikiPage } from "@blockmap/shared/wikiApi";
import { computed } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, attempt, type Res, type Success } from "../api";
import { currentMap, isModerator, readOnly, user } from "../state";
import { wikiTick } from "./live";

/** What a page request answers: the page, or that there is none (and no old name leads to one). */
export type Loaded = { found: false } | { found: true; page: WikiPage };

/** The page of a slug. `live` loads it again after any wiki change; the editor does not, so it keeps its text. */
export function useWikiPage(slug: string, live = true): AsyncState<Loaded> {
	return useAsync(
		async (): Promise<Loaded> => {
			const res = await attempt(() =>
				api.api.wiki.pages[":slug"].$get({ param: { slug } }),
			);
			if (res.ok) return { found: true, page: res.body };
			if (res.status === 404) return { found: false };
			throw new Error(res.error);
		},
		[slug],
		live ? { refresh: wikiTick } : {},
	);
}

/** The front page. Only loaded when `enabled`. */
export function useWikiHome(enabled = true): AsyncState<WikiHome> {
	return useAsync(
		enabled
			? async () => {
					const res = await attempt(() => api.api.wiki.home.$get());
					if (!res.ok) throw new Error(res.error);
					return res.body;
				}
			: null,
		[enabled],
		{ refresh: wikiTick },
	);
}

/** Runs an API call for a load: its body, or an error with the server's message. */
export async function call<R extends Res>(
	request: () => Promise<R>,
): Promise<Success<R>> {
	const res = await attempt(request);
	if (!res.ok) throw new Error(res.error);
	return res.body;
}

export type PageOf<T> = { items: T[]; next: string | null };

export type Paged<T> = {
	/** What is loaded so far; null until the first page arrives. */
	items: T[] | null;
	error: string | null;
	busy: boolean;
	/** Loads the next page, when there is one. */
	more: () => void;
	/** Tries what failed again: the first page, or the next one. */
	retry: () => void;
	hasMore: boolean;
};

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A list that loads a page at a time, from the first. `load(cursor)` gets null for the first
 * page and the previous page's `next` after that. It starts again when `key` changes, and
 * whenever the wiki changes.
 */
export function usePaged<T>(
	load: (cursor: string | null) => Promise<PageOf<T>>,
	key: string,
): Paged<T> {
	const tick = wikiTick.value;
	const [state, setState] = useState<{
		items: T[] | null;
		next: string | null;
		error: string | null;
		busy: boolean;
	}>({ items: null, next: null, error: null, busy: true });
	const [round, setRound] = useState(0);
	const generation = useRef(0);
	const loader = useRef(load);
	loader.current = load;

	useEffect(() => {
		const gen = ++generation.current;
		setState((s) => ({ ...s, busy: true, error: null }));
		loader.current(null).then(
			(page) => {
				if (gen === generation.current)
					setState({
						items: page.items,
						next: page.next,
						error: null,
						busy: false,
					});
			},
			(e: unknown) => {
				if (gen === generation.current)
					setState((s) => ({ ...s, error: messageOf(e), busy: false }));
			},
		);
	}, [key, tick, round]);

	const more = () => {
		if (state.next === null || state.busy) return;
		const gen = ++generation.current;
		const cursor = state.next;
		setState((s) => ({ ...s, busy: true, error: null }));
		loader.current(cursor).then(
			(page) => {
				if (gen === generation.current)
					setState((s) => ({
						items: [...(s.items ?? []), ...page.items],
						next: page.next,
						error: null,
						busy: false,
					}));
			},
			(e: unknown) => {
				if (gen === generation.current)
					setState((s) => ({ ...s, error: messageOf(e), busy: false }));
			},
		);
	};

	return {
		items: state.items,
		error: state.error,
		busy: state.busy,
		more,
		retry: () => (state.items === null ? setRound((r) => r + 1) : more()),
		hasMore: state.next !== null,
	};
}

/** The viewer may change the wiki: logged in, an editor, and not held back by maintenance. */
export const wikiWritable = computed(() => {
	const detail = currentMap.value;
	return (
		user.value !== null &&
		detail !== null &&
		canEdit(detail.role) &&
		!readOnly.value
	);
});

/** Owners set the front page. */
export const wikiOwner = computed(() => {
	const detail = currentMap.value;
	return detail !== null && canManage(detail.role);
});

/** Moderators may delete and restore others' pages. */
export const wikiModerator = isModerator;
