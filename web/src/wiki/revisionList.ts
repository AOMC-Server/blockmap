import { useAsync } from "@aomc-server/block-ui/hooks";
import type { WikiRevisionInfo } from "@blockmap/shared/wikiApi";
import { api } from "../api";
import { call } from "./data";
import { wikiTick } from "./live";

/**
 * Every revision of a page, newest first. All of them are loaded (a page at a time), because a
 * revision's number on its page counts the ones before it.
 */
export function useRevisions(slug: string) {
	return useAsync<WikiRevisionInfo[]>(
		async () => {
			const all: WikiRevisionInfo[] = [];
			let before = null as number | null;
			do {
				const body = await call(() =>
					api.api.wiki.pages[":slug"].history.$get({
						param: { slug },
						query: {
							limit: "100",
							...(before === null ? {} : { before: String(before) }),
						},
					}),
				);
				all.push(...body.revisions);
				before = body.nextBefore;
			} while (before !== null);
			return all;
		},
		[slug],
		{ refresh: wikiTick },
	);
}

/**
 * The number each revision has on its page: 1 for the first one made, counting up. Takes the
 * revisions newest first, as the history lists them.
 */
export function revisionNumbers(
	newestFirst: readonly Pick<WikiRevisionInfo, "id">[],
): Map<number, number> {
	const numbers = new Map<number, number>();
	newestFirst.forEach((rev, i) => {
		numbers.set(rev.id, newestFirst.length - i);
	});
	return numbers;
}
