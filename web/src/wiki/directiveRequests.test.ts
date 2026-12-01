import { describe, expect, test } from "bun:test";
import {
	createDirectiveCache,
	DirectiveError,
	directiveFailure,
	directiveKey,
	filterMapUrl,
	layerMapUrl,
	mapAltText,
	pageFilter,
	parseColumns,
	parseDirectiveKey,
} from "./directiveRequests";

/** A request that answers when told to, and records the signal it was given. */
function deferredSend() {
	const calls: {
		name: string;
		attributes: Record<string, string>;
		signal: AbortSignal;
	}[] = [];
	const resolvers: {
		resolve: (v: unknown) => void;
		reject: (e: unknown) => void;
	}[] = [];
	const send = (
		name: string,
		attributes: Record<string, string>,
		signal: AbortSignal,
	) => {
		calls.push({ name, attributes, signal });
		return new Promise<unknown>((resolve, reject) => {
			resolvers.push({ resolve, reject });
		});
	};
	return { send, calls, resolvers };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("directiveKey", () => {
	test("ignores the order the attributes were written in", () => {
		expect(directiveKey("features", { filter: "type:pin", sort: "name" })).toBe(
			directiveKey("features", { sort: "name", filter: "type:pin" }),
		);
	});

	test("tells apart names, values and attribute sets", () => {
		const keys = new Set([
			directiveKey("features", { filter: "a" }),
			directiveKey("pages", { filter: "a" }),
			directiveKey("features", { filter: "b" }),
			directiveKey("features", { filter: "a", sort: "" }),
			directiveKey("features", {}),
		]);
		expect(keys.size).toBe(5);
	});

	test("parses back into the request it came from", () => {
		const key = directiveKey("pages", { filter: 'tags:"a, b"', limit: "5" });
		expect(parseDirectiveKey(key)).toEqual({
			name: "pages",
			attributes: { filter: 'tags:"a, b"', limit: "5" },
		});
	});
});

describe("createDirectiveCache", () => {
	test("identical requests share one answer, whatever the attribute order", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const a = load("features", { filter: "x", sort: "name" });
		const b = load("features", { sort: "name", filter: "x" });
		expect(calls.length).toBe(1);
		resolvers[0]?.resolve({ rows: [] });
		expect(await a).toEqual({ rows: [] });
		expect(await b).toEqual({ rows: [] });
	});

	test("keeps a settled answer for later callers", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const first = load("map", { filter: "x" });
		resolvers[0]?.resolve("picture");
		await first;
		expect(await load("map", { filter: "x" })).toBe("picture");
		expect(calls.length).toBe(1);
	});

	test("does not keep a failure, so it is tried again", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const first = load("map", { filter: "x" });
		resolvers[0]?.reject(new DirectiveError("nope"));
		await expect(first).rejects.toThrow("nope");
		await tick();
		const second = load("map", { filter: "x" });
		expect(calls.length).toBe(2);
		resolvers[1]?.resolve("ok");
		expect(await second).toBe("ok");
	});

	test("aborts the request once its only caller has gone", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const caller = new AbortController();
		const pending = load("features", { filter: "x" }, caller.signal);
		pending.catch(() => {});
		expect(calls[0]?.signal.aborted).toBe(false);
		caller.abort();
		expect(calls[0]?.signal.aborted).toBe(true);
		resolvers[0]?.reject(new Error("aborted"));
		await expect(pending).rejects.toThrow("aborted");
		load("features", { filter: "x" });
		expect(calls.length).toBe(2);
	});

	test("keeps the request while another caller still wants it", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const gone = new AbortController();
		const stays = new AbortController();
		load("features", { filter: "x" }, gone.signal);
		const kept = load("features", { filter: "x" }, stays.signal);
		gone.abort();
		expect(calls[0]?.signal.aborted).toBe(false);
		resolvers[0]?.resolve("rows");
		expect(await kept).toBe("rows");
	});

	test("does not abort a request that has already settled", async () => {
		const { send, calls, resolvers } = deferredSend();
		const load = createDirectiveCache(send);
		const caller = new AbortController();
		const pending = load("pages", {}, caller.signal);
		resolvers[0]?.resolve("pages");
		await pending;
		caller.abort();
		expect(calls[0]?.signal.aborted).toBe(false);
	});

	test("a caller whose signal was already aborted does not keep the request alive", () => {
		const { send, calls } = deferredSend();
		const load = createDirectiveCache(send);
		const aborted = new AbortController();
		aborted.abort();
		load("pages", {}, aborted.signal).catch(() => {});
		expect(calls[0]?.signal.aborted).toBe(true);
	});
});

describe("parseColumns", () => {
	test("keeps the columns in the order written, without repeats or unknown names", () => {
		expect(parseColumns("owner, name,owner,colour,page")).toEqual([
			"owner",
			"name",
			"page",
		]);
	});

	test("uses the defaults when none are named", () => {
		expect(parseColumns(undefined)).toEqual(["name", "layer", "coordinates"]);
		expect(parseColumns("")).toEqual(["name", "layer", "coordinates"]);
		expect(parseColumns(" , ")).toEqual(["name", "layer", "coordinates"]);
	});

	test("matches the server: names are case-sensitive", () => {
		expect(parseColumns("Name")).toEqual(["name", "layer", "coordinates"]);
	});

	test("returns a fresh array each time", () => {
		const first = parseColumns(undefined);
		first.push("owner");
		expect(parseColumns(undefined)).toEqual(["name", "layer", "coordinates"]);
	});
});

describe("pageFilter", () => {
	test("quotes the slug, so spaces and commas stay in one value", () => {
		expect(pageFilter("Iron_farm")).toBe('page:"Iron_farm"');
		expect(pageFilter("Iron, farm")).toBe('page:"Iron, farm"');
	});

	test("has no filter for a title with a double quote", () => {
		expect(pageFilter('The "best" farm')).toBeNull();
	});
});

describe("directiveFailure", () => {
	test("takes the first issue's message and position", () => {
		const error = directiveFailure(400, {
			error: "invalid filter",
			issues: [
				{
					path: ["attributes", "filter"],
					message: "Unknown field “colour”",
					at: 4,
				},
			],
		});
		expect(error).toBeInstanceOf(DirectiveError);
		expect(error.message).toBe("Unknown field “colour”");
		expect(error.at).toBe(4);
	});

	test("an attribute problem has no position", () => {
		const error = directiveFailure(400, {
			error: "invalid request",
			issues: [{ path: ["attributes", "columns"], message: "Unknown column" }],
		});
		expect(error.message).toBe("Unknown column");
		expect(error.at).toBeNull();
	});

	test("falls back to the error text, then the status", () => {
		expect(directiveFailure(404, { error: "unknown directive" }).message).toBe(
			"unknown directive",
		);
		expect(directiveFailure(500, null).message).toBe("The server answered 500");
		expect(directiveFailure(500, "<html>").message).toBe(
			"The server answered 500",
		);
	});
});

describe("map links", () => {
	test("filterMapUrl names the dimension and the filter when there are some", () => {
		expect(filterMapUrl('type:pin "a b"', "overworld")).toBe(
			"/v2/?dim=overworld&filter=type%3Apin+%22a+b%22",
		);
		expect(filterMapUrl("tags:x")).toBe("/v2/?filter=tags%3Ax");
		expect(filterMapUrl(undefined, undefined)).toBe("/v2/");
		expect(filterMapUrl("  ")).toBe("/v2/");
	});

	test("layerMapUrl shows only that layer", () => {
		expect(layerMapUrl("the_end", 7)).toBe("/v2/?dim=the_end&layers=7");
	});

	test("mapAltText describes the filter", () => {
		expect(mapAltText('page:"Iron farm"')).toBe(
			'Map of the features matching “page:"Iron farm"”',
		);
		expect(mapAltText(undefined)).toBe("Map of all features");
	});
});
