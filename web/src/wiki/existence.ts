/**
 * Which slugs have pages, for drawing links: asked for in batches (one request for the links a
 * screen wants), remembered, and asked again after a change. Pure: the request is passed in.
 */
import { slugKey } from "@blockmap/shared/wiki";
import { MAX_RESOLVE_SLUGS, type WikiResolved } from "@blockmap/shared/wikiApi";

/** Answers in the order asked; null when the request failed. */
export type Resolver = (slugs: string[]) => Promise<WikiResolved[] | null>;

export function createPageExistence(resolve: Resolver, delayMs = 10) {
	/** Key (slugKey) -> whether a live page has it. */
	const exists = new Map<string, boolean>();
	/** Key -> the generation it was last answered in. */
	const answered = new Map<string, number>();
	/** Key -> the generation of the request that is asking for it. */
	const asking = new Map<string, number>();
	/** Key -> the slug to ask for, waiting for the next batch. */
	const queued = new Map<string, string>();
	const listeners = new Set<() => void>();
	let generation = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const notify = () => {
		for (const fn of [...listeners]) fn();
	};

	function ask(entries: [string, string][]) {
		const gen = generation;
		for (const [key] of entries) asking.set(key, gen);
		const done = () => {
			for (const [key] of entries) {
				if (asking.get(key) === gen) asking.delete(key);
			}
		};
		resolve(entries.map(([, slug]) => slug)).then(
			(results) => {
				done();
				if (!results) return;
				entries.forEach(([key], i) => {
					const r = results[i];
					if (!r) return;
					exists.set(key, r.exists);
					answered.set(key, gen);
				});
				// Answered before a change: ask again for these.
				if (gen !== generation) want(entries.map(([, slug]) => slug));
				notify();
			},
			() => done(),
		);
	}

	function flush() {
		timer = undefined;
		const all = [...queued];
		queued.clear();
		for (let i = 0; i < all.length; i += MAX_RESOLVE_SLUGS) {
			ask(all.slice(i, i + MAX_RESOLVE_SLUGS));
		}
	}

	function want(slugs: readonly string[]) {
		let added = false;
		for (const slug of slugs) {
			const key = slugKey(slug);
			if (key === "" || queued.has(key)) continue;
			if (answered.get(key) === generation) continue;
			if (asking.get(key) === generation) continue;
			queued.set(key, slug);
			added = true;
		}
		if (added && timer === undefined) timer = setTimeout(flush, delayMs);
	}

	return {
		/** Asks for the slugs that are not known yet (in this generation). Batches calls made together. */
		want,
		/** Whether a live page has the slug; undefined while not known. */
		known: (slug: string): boolean | undefined => exists.get(slugKey(slug)),
		/** Marks everything known as possibly out of date: it is asked for again when wanted. */
		invalidate() {
			generation++;
			notify();
		},
		get generation() {
			return generation;
		},
		/** Called when a result arrives or the answers are invalidated. Returns the unsubscribe. */
		subscribe(fn: () => void) {
			listeners.add(fn);
			return () => {
				listeners.delete(fn);
			};
		},
	};
}

export type PageExistence = ReturnType<typeof createPageExistence>;
