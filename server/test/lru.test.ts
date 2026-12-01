import { describe, expect, test } from "bun:test";
import { createLruCache } from "../src/lru";

describe("the bounded cache", () => {
	test("keeps at most the given number, and a read makes an entry recent", () => {
		const cache = createLruCache<number>(2);
		cache.set("a", 1);
		cache.set("b", 2);
		expect(cache.get("a")).toBe(1);
		cache.set("c", 3);
		expect(cache.get("b")).toBeUndefined();
		expect(cache.get("a")).toBe(1);
		expect(cache.get("c")).toBe(3);
		expect(cache.size).toBe(2);
	});

	test("setting a key again replaces its value without growing", () => {
		const cache = createLruCache<string>(2);
		cache.set("a", "x");
		cache.set("a", "y");
		expect(cache.get("a")).toBe("y");
		expect(cache.size).toBe(1);
	});
});
