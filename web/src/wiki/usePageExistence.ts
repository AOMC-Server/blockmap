import { useEffect, useState } from "preact/hooks";
import { api, attempt } from "../api";
import { createPageExistence } from "./existence";

/** The answers of the server, shared by every view of the wiki on this page. */
export const pageExistence = createPageExistence(async (slugs) => {
	const res = await attempt(() =>
		api.api.wiki.resolve.$post({ json: { slugs } }),
	);
	return res.ok ? res.body.pages : null;
});

/**
 * Which of the slugs a body links to have pages: asks for them in one batch, and renders again
 * when the answers come. Returns the `pageExists` for a MarkupContext (undefined while unknown,
 * which is shown as an existing page).
 */
export function usePageExistence(
	slugs: readonly string[],
): (slug: string) => boolean | undefined {
	const [, setAnswers] = useState(0);
	useEffect(() => pageExistence.subscribe(() => setAnswers((n) => n + 1)), []);
	const joined = [...new Set(slugs)].join("\n");
	const generation = pageExistence.generation;
	useEffect(() => {
		if (joined !== "") pageExistence.want(joined.split("\n"));
	}, [joined, generation]);
	return pageExistence.known;
}
