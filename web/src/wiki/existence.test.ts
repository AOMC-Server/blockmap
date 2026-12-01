import { describe, expect, test } from "bun:test";
import type { WikiResolved } from "@blockmap/shared/wikiApi";
import { createPageExistence } from "./existence";

const tick = () => new Promise((r) => setTimeout(r, 30));

/** A resolver that records its calls; a slug is live unless it is "Missing". */
function fakeResolver() {
	const calls: string[][] = [];
	const resolve = async (slugs: string[]): Promise<WikiResolved[] | null> => {
		calls.push(slugs);
		return slugs.map((slug) => ({ slug, exists: slug !== "Missing" }));
	};
	return { calls, resolve };
}

describe("createPageExistence", () => {
	test("slugs wanted together are asked for in one request", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		ex.want(["Iron_farm", "Gold_farm"]);
		ex.want(["Missing"]);
		await tick();
		expect(f.calls).toEqual([["Iron_farm", "Gold_farm", "Missing"]]);
		expect(ex.known("Iron_farm")).toBe(true);
		expect(ex.known("Missing")).toBe(false);
	});

	test("answers are kept, whatever the case", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		expect(ex.known("Iron_farm")).toBeUndefined();
		ex.want(["Iron_farm"]);
		await tick();
		expect(ex.known("iron_FARM")).toBe(true);
		ex.want(["IRON_FARM"]);
		await tick();
		expect(f.calls).toHaveLength(1);
	});

	test("nothing is asked for twice, and empty slugs are never asked", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		ex.want(["A", "", "A"]);
		await tick();
		ex.want(["A"]);
		await tick();
		expect(f.calls).toEqual([["A"]]);
	});

	test("after an invalidation the answers are asked for again", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		ex.want(["A"]);
		await tick();
		const before = ex.generation;
		ex.invalidate();
		expect(ex.generation).toBe(before + 1);
		expect(ex.known("A")).toBe(true);
		ex.want(["A"]);
		await tick();
		expect(f.calls).toEqual([["A"], ["A"]]);
	});

	test("requests of more than the limit are split", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		const slugs = Array.from({ length: 1200 }, (_, i) => `P${i}`);
		ex.want(slugs);
		await tick();
		expect(f.calls.map((c) => c.length)).toEqual([500, 500, 200]);
		expect(ex.known("P1199")).toBe(true);
	});

	test("a failed request leaves the slugs unknown and asks again later", async () => {
		let fail = true;
		const calls: string[][] = [];
		const ex = createPageExistence(async (slugs) => {
			calls.push(slugs);
			if (fail) return null;
			return slugs.map((slug) => ({ slug, exists: true }));
		});
		ex.want(["A"]);
		await tick();
		expect(ex.known("A")).toBeUndefined();
		fail = false;
		ex.want(["A"]);
		await tick();
		expect(calls).toEqual([["A"], ["A"]]);
		expect(ex.known("A")).toBe(true);
	});

	test("listeners hear about answers and invalidations until they unsubscribe", async () => {
		const f = fakeResolver();
		const ex = createPageExistence(f.resolve);
		let heard = 0;
		const off = ex.subscribe(() => {
			heard++;
		});
		ex.want(["A"]);
		await tick();
		expect(heard).toBe(1);
		ex.invalidate();
		expect(heard).toBe(2);
		off();
		ex.invalidate();
		expect(heard).toBe(2);
	});

	test("a request overtaken by an invalidation is asked for again", async () => {
		const calls: string[][] = [];
		const answers: ((r: WikiResolved[] | null) => void)[] = [];
		const ex = createPageExistence(
			(slugs) =>
				new Promise<WikiResolved[] | null>((resolve) => {
					calls.push(slugs);
					answers.push(resolve);
				}),
		);
		ex.want(["A"]);
		await tick();
		expect(calls).toEqual([["A"]]);
		ex.invalidate();
		answers[0]?.([{ slug: "A", exists: false }]);
		await tick();
		expect(calls).toHaveLength(2);
		answers[1]?.([{ slug: "A", exists: true }]);
		await tick();
		expect(ex.known("A")).toBe(true);
	});
});
