import type { WikiPage, WikiPageListItem } from "@blockmap/shared/wikiApi";
import { useEffect, useState } from "preact/hooks";
import { api, attempt } from "../api";

/** How long to wait after the last keystroke before asking the server. */
export const SEARCH_DELAY_MS = 250;

export async function searchPages(
	q: string,
	limit: number,
	signal?: AbortSignal,
): Promise<WikiPageListItem[]> {
	const res = await attempt(() =>
		api.api.wiki.pages.$get(
			{ query: { q, limit: String(limit) } },
			{ init: { signal } },
		),
	);
	if (!res.ok) throw new Error(res.error);
	return res.body.pages;
}

export async function fetchPage(
	slug: string,
	signal?: AbortSignal,
): Promise<WikiPage> {
	const res = await attempt(() =>
		api.api.wiki.pages[":slug"].$get({ param: { slug } }, { init: { signal } }),
	);
	if (!res.ok) throw new Error(res.error);
	return res.body;
}

export type PageSearch = {
	/** The pages for the text: the last answer while a newer one is on its way; null without text. */
	items: WikiPageListItem[] | null;
	error: string | null;
	/** No answer for the current text yet. */
	pending: boolean;
};

/**
 * The pages whose title or text match `text`, as the text is typed. Each keystroke aborts the
 * request in flight; the request is sent once the typing pauses.
 */
export function usePageSearch(text: string, limit: number): PageSearch {
	const q = text.trim();
	const [answer, setAnswer] = useState<{
		query: string;
		limit: number;
		items: WikiPageListItem[];
		error: string | null;
	} | null>(null);

	useEffect(() => {
		if (q === "") return;
		const abort = new AbortController();
		const timer = setTimeout(() => {
			searchPages(q, limit, abort.signal).then(
				(items) => setAnswer({ query: q, limit, items, error: null }),
				(e: unknown) => {
					if (abort.signal.aborted) return;
					setAnswer({
						query: q,
						limit,
						items: [],
						error: e instanceof Error ? e.message : String(e),
					});
				},
			);
		}, SEARCH_DELAY_MS);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	}, [q, limit]);

	if (q === "") return { items: null, error: null, pending: false };
	const current = answer?.query === q && answer.limit === limit ? answer : null;
	return {
		items: answer?.items ?? null,
		error: current?.error ?? null,
		pending: current === null,
	};
}
