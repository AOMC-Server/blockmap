import { slugKey } from "@blockmap/shared/wiki";

/** Unsaved text of an editor, kept in the browser until it is saved or discarded (W7.3). */
export type Draft = {
	title: string;
	body: string;
	comment: string;
	/** The revision the text was started from; null for a page that did not exist yet. */
	baseRevisionId: number | null;
	/** Unix ms of the last change. */
	savedAt: number;
};

export type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "wiki-draft:";

export const draftKey = (slug: string) => `${PREFIX}${slugKey(slug)}`;

/** The browser's local storage, or null where it cannot be used (some private modes). */
export function browserStore(): DraftStore | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

function isDraft(value: unknown): value is Draft {
	if (typeof value !== "object" || value === null) return false;
	const d = value as Record<string, unknown>;
	return (
		typeof d.title === "string" &&
		typeof d.body === "string" &&
		typeof d.comment === "string" &&
		(d.baseRevisionId === null || typeof d.baseRevisionId === "number") &&
		typeof d.savedAt === "number"
	);
}

export function loadDraft(
	slug: string,
	store: DraftStore | null = browserStore(),
): Draft | null {
	const raw = store?.getItem(draftKey(slug)) ?? null;
	if (raw === null) return null;
	try {
		const value: unknown = JSON.parse(raw);
		return isDraft(value) ? value : null;
	} catch {
		return null;
	}
}

export function saveDraft(
	slug: string,
	draft: Draft,
	store: DraftStore | null = browserStore(),
): void {
	try {
		store?.setItem(draftKey(slug), JSON.stringify(draft));
	} catch {
		// Full storage: the text stays in the editor, it just won't survive a reload.
	}
}

export function clearDraft(
	slug: string,
	store: DraftStore | null = browserStore(),
): void {
	store?.removeItem(draftKey(slug));
}
