import {
	type Browser,
	type BrowserContext,
	chromium,
	type Page,
} from "playwright";

/**
 * The one shared browser toolkit, used by `bun run shot` (scripts/shot.ts). Don't hand-roll
 * Chromium/CDP scripts with fixed sleeps; extend this file instead.
 *
 *   const browser = await launchBrowser();
 *   const ctx = await newContext(browser, { base, width: 390, cookie });
 *   const page = await ctx.newPage();
 *   const issues = trackIssues(page);
 *   await page.goto(`${base}/wiki`);
 *   await settle(page);
 *   issues.errors();   // → string[] (empty = clean)
 */

export const MOBILE_WIDTH = 390;
export const DESKTOP_WIDTH = 1440;
const VIEWPORT_HEIGHT = 900;
export const SESSION_COOKIE = "blockmap_session";

/** POSTs that only read, allowed in read-only contexts. */
const READ_POSTS = [/^\/api\/wiki\/resolve\/?$/, /^\/api\/wiki\/directive\/?$/];

export class BrowserMissingError extends Error {}

/** Playwright's own pinned Chromium (installed by `bun run setup:browsers`). */
export async function launchBrowser(): Promise<Browser> {
	try {
		return await chromium.launch();
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/Executable doesn't exist|playwright install/i.test(msg))
			throw new BrowserMissingError(
				"Chromium is not installed: run `bun run setup:browsers`",
			);
		throw err;
	}
}

/** Closes the browser without hanging: Playwright under Bun can stall on shutdown. */
export async function closeBrowser(
	browser: Browser,
	timeoutMs = 8000,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<"timeout">((resolve) => {
		timer = setTimeout(() => resolve("timeout"), timeoutMs);
	});
	const result = await Promise.race([
		browser.close().then(() => "closed" as const),
		timedOut,
	]);
	clearTimeout(timer);
	if (result === "timeout")
		console.warn(`[browser] close() did not finish within ${timeoutMs} ms`);
}

export type ContextOptions = {
	base: string;
	width?: number;
	height?: number;
	/** Value of the session cookie, to be logged in. */
	cookie?: string;
	js?: boolean;
	/** Abort every write (non-GET/HEAD, except the POSTs that only read). */
	readOnly?: boolean;
	/** Appearance, written into the app's saved settings before any page loads. */
	mode?: "dark" | "light";
	style?: string;
};

export async function newContext(
	browser: Browser,
	opts: ContextOptions,
): Promise<BrowserContext> {
	const width = opts.width ?? DESKTOP_WIDTH;
	const context = await browser.newContext({
		viewport: { width, height: opts.height ?? VIEWPORT_HEIGHT },
		deviceScaleFactor: 1,
		hasTouch: width < 768,
		javaScriptEnabled: opts.js ?? true,
		locale: "en-GB",
		serviceWorkers: "block",
	});
	if (opts.mode || opts.style) {
		await context.addInitScript(
			(appearance) => {
				const key = "blockmap.settings";
				let saved: Record<string, unknown> = {};
				try {
					saved = JSON.parse(localStorage.getItem(key) || "{}");
				} catch {}
				localStorage.setItem(key, JSON.stringify({ ...saved, ...appearance }));
			},
			{
				...(opts.mode ? { mode: opts.mode } : {}),
				...(opts.style ? { style: opts.style } : {}),
			},
		);
	}
	if (opts.readOnly) {
		await context.route("**/*", (route) => {
			const request = route.request();
			const method = request.method();
			if (method === "GET" || method === "HEAD") return route.fallback();
			const path = new URL(request.url()).pathname;
			if (method === "POST" && READ_POSTS.some((p) => p.test(path)))
				return route.fallback();
			return route.abort("blockedbyclient");
		});
	}
	if (opts.cookie)
		await context.addCookies([
			{
				name: SESSION_COOKIE,
				value: opts.cookie,
				url: opts.base,
				httpOnly: true,
				sameSite: "Lax",
			},
		]);
	return context;
}

export type Issues = {
	console: string[];
	pageErrors: string[];
	failedRequests: string[];
	/** Console errors and warnings, page errors and failed requests. */
	errors(): string[];
};

const trimUrl = (url: string) =>
	url.length > 140 ? `${url.slice(0, 137)}...` : url;

/** Collects problems on a page for its whole life. Requests the browser cancelled (ERR_ABORTED) don't count. */
export function trackIssues(page: Page): Issues {
	const issues: Issues = {
		console: [],
		pageErrors: [],
		failedRequests: [],
		errors() {
			return [
				...this.console.map((m) => `console: ${m}`),
				...this.pageErrors.map((m) => `page error: ${m}`),
				...this.failedRequests.map((m) => `request: ${m}`),
			];
		},
	};
	page.on("console", (msg) => {
		const type = msg.type();
		if (type !== "error" && type !== "warning") return;
		const text = msg.text();
		if (/^Failed to load resource/i.test(text)) return; // reported by the request listeners
		const loc = msg.location();
		const where = loc.url ? ` (${trimUrl(loc.url)}:${loc.lineNumber})` : "";
		issues.console.push(`${type}: ${text.slice(0, 300)}${where}`);
	});
	page.on("pageerror", (err) =>
		issues.pageErrors.push(
			(err.stack ?? err.message).split("\n").slice(0, 3).join(" | "),
		),
	);
	page.on("requestfailed", (req) => {
		const failure = req.failure()?.errorText ?? "failed";
		if (/ERR_ABORTED|blockedbyclient/i.test(failure)) return;
		issues.failedRequests.push(
			`${req.method()} ${trimUrl(req.url())}: ${failure}`,
		);
	});
	page.on("response", (res) => {
		if (res.status() < 400) return;
		issues.failedRequests.push(
			`${res.request().method()} ${trimUrl(res.url())}: HTTP ${res.status()}`,
		);
	});
	return issues;
}

/**
 * Waits until the page has settled: fonts loaded, images decoded, and no request in flight for
 * `quietMs` (the map keeps streaming events, so event streams don't count). Gives up after
 * `maxMs`. No fixed sleeps: on a quiet page this returns in a few hundred milliseconds.
 */
export async function settle(
	page: Page,
	{ quietMs = 300, maxMs = 5000 } = {},
): Promise<void> {
	const deadline = Date.now() + maxMs;
	let inFlight = 0;
	let lastChange = Date.now();
	const counts = (req: { url(): string; resourceType(): string }) =>
		req.resourceType() !== "eventsource" && !/\/events(\?|$)/.test(req.url());
	const start = (req: { url(): string; resourceType(): string }) => {
		if (!counts(req)) return;
		inFlight++;
		lastChange = Date.now();
	};
	const end = (req: { url(): string; resourceType(): string }) => {
		if (!counts(req)) return;
		inFlight = Math.max(0, inFlight - 1);
		lastChange = Date.now();
	};
	page.on("request", start);
	page.on("requestfinished", end);
	page.on("requestfailed", end);
	try {
		await page
			.evaluate(async (max) => {
				const images = [...document.images].filter((img) => !img.complete);
				const loaded = Promise.all([
					document.fonts.ready,
					...images.map(
						(img) =>
							new Promise((r) => {
								img.onload = img.onerror = r;
							}),
					),
				]);
				await Promise.race([loaded, new Promise((r) => setTimeout(r, max))]);
			}, maxMs)
			.catch(() => {});
		while (Date.now() < deadline) {
			if (inFlight === 0 && Date.now() - lastChange >= quietMs) break;
			await new Promise((r) => setTimeout(r, 50));
		}
		// Two frames, so the map's canvas has drawn what just arrived.
		await page
			.evaluate(
				() =>
					new Promise((r) =>
						requestAnimationFrame(() => requestAnimationFrame(r)),
					),
			)
			.catch(() => {});
	} finally {
		page.off("request", start);
		page.off("requestfinished", end);
		page.off("requestfailed", end);
	}
}

/** Like Promise.all(items.map(fn)) with at most `limit` at once (many parallel pages crash headless Chromium). */
export async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const out: R[] = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) {
				const i = next++;
				out[i] = await fn(items[i] as T);
			}
		}),
	);
	return out;
}
