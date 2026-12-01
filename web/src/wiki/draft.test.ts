import { describe, expect, test } from "bun:test";
import {
	clearDraft,
	type Draft,
	type DraftStore,
	draftKey,
	loadDraft,
	saveDraft,
} from "./draft";

function memoryStore(): DraftStore & { items: Map<string, string> } {
	const items = new Map<string, string>();
	return {
		items,
		getItem: (k) => items.get(k) ?? null,
		setItem: (k, v) => {
			items.set(k, v);
		},
		removeItem: (k) => {
			items.delete(k);
		},
	};
}

const draft: Draft = {
	title: "Iron farm",
	body: "Text with [[Redstone]]",
	comment: "more",
	baseRevisionId: 42,
	savedAt: 1_700_000_000_000,
};

describe("drafts", () => {
	test("keyed by the slug, ignoring case", () => {
		expect(draftKey("Iron_farm")).toBe(draftKey("iron_FARM"));
		expect(draftKey("Iron_farm")).not.toBe(draftKey("Gold_farm"));
	});

	test("a saved draft is loaded back as it was", () => {
		const store = memoryStore();
		saveDraft("Iron_farm", draft, store);
		expect(loadDraft("iron_farm", store)).toEqual(draft);
	});

	test("a new page's draft has no base revision", () => {
		const store = memoryStore();
		saveDraft("New", { ...draft, baseRevisionId: null }, store);
		expect(loadDraft("New", store)?.baseRevisionId).toBeNull();
	});

	test("cleared drafts are gone", () => {
		const store = memoryStore();
		saveDraft("Iron_farm", draft, store);
		clearDraft("Iron_farm", store);
		expect(loadDraft("Iron_farm", store)).toBeNull();
	});

	test("damaged or foreign data is ignored", () => {
		const store = memoryStore();
		store.items.set(draftKey("A"), "{not json");
		expect(loadDraft("A", store)).toBeNull();
		store.items.set(draftKey("A"), JSON.stringify({ title: 3 }));
		expect(loadDraft("A", store)).toBeNull();
		store.items.set(draftKey("A"), JSON.stringify({ ...draft, savedAt: "x" }));
		expect(loadDraft("A", store)).toBeNull();
	});

	test("without storage nothing is kept and nothing fails", () => {
		expect(loadDraft("A", null)).toBeNull();
		expect(() => saveDraft("A", draft, null)).not.toThrow();
		expect(() => clearDraft("A", null)).not.toThrow();
	});

	test("a full store does not break editing", () => {
		const store: DraftStore = {
			getItem: () => null,
			setItem: () => {
				throw new Error("QuotaExceededError");
			},
			removeItem: () => {},
		};
		expect(() => saveDraft("A", draft, store)).not.toThrow();
	});
});
