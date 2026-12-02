import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import type { Page } from "playwright";
import {
	BrowserMissingError,
	closeBrowser,
	DESKTOP_WIDTH,
	launchBrowser,
	MOBILE_WIDTH,
	mapLimit,
	newContext,
	settle,
	trackIssues,
} from "./lib/browser";

const ROLES = ["editor", "moderator", "owner"] as const;

const USAGE = `Screenshots + health report for pages of a running server (read-only by default).

  bun run shot /wiki /v2/                         390 and ${DESKTOP_WIDTH} px wide, logged out
  bun run shot /wiki/Some_page --as owner         logged in (session from \`bun run shot:login\`)
  bun run shot '/v2/?dim=overworld&x=0&z=0&zoom=-1' --click-at 720,450 --wait .popup

Options:
  --as <${ROLES.join("|")}>   log in with the session saved by \`bun run shot:login --role <role>\`
  --cookie <value>          log in with this session cookie value instead
  --width <w,w>             viewport widths (default ${MOBILE_WIDTH},${DESKTOP_WIDTH}); --height <h> (default 900)
  --full                    full-page screenshot
  --mode <dark|light>       colour mode; --style <bedrock|win98|xp|modern> interface style
  --base <url>              server (default $SHOT_BASE or http://localhost:3000)
  --write                   allow writes (POST/PATCH/...); by default they are aborted
  --name <name>             file name stem instead of one made from the route
Steps, run in the order given, after the page has settled:
  --click <selector>        click an element
  --click-text <text>       click the first button or link whose text is <text>
  --click-at <x,y>          click at viewport coordinates (e.g. a feature on the map)
  --drag '<from> -> <to>'   press the mouse on one element and release it on another (selectors)
  --press <key>             press a key (e.g. Escape)
  --fill <selector=text>    type into an input
  --wait <selector>         wait until an element is visible
  --eval <js>               run an expression in the page and print what it returns
Each step is followed by a settle (fonts, images, no requests in flight), never a fixed sleep.

PNGs: .shots/<name>-<width>[-<role>].png. Open them with the read tool and LOOK at them.
Exit code is non-zero on HTTP errors, console errors/warnings, page errors or failed requests.`;

const {
	values,
	positionals: routes,
	tokens,
} = parseArgs({
	allowPositionals: true,
	tokens: true,
	options: {
		as: { type: "string" },
		cookie: { type: "string" },
		width: { type: "string" },
		height: { type: "string" },
		base: { type: "string" },
		name: { type: "string" },
		full: { type: "boolean" },
		mode: { type: "string" },
		style: { type: "string" },
		write: { type: "boolean" },
		click: { type: "string", multiple: true },
		"click-text": { type: "string", multiple: true },
		"click-at": { type: "string", multiple: true },
		drag: { type: "string", multiple: true },
		press: { type: "string", multiple: true },
		fill: { type: "string", multiple: true },
		wait: { type: "string", multiple: true },
		eval: { type: "string", multiple: true },
		help: { type: "boolean", short: "h" },
	},
});

function die(message: string, code = 2): never {
	console.error(message);
	process.exit(code);
}
if (values.help || routes.length === 0) {
	console.log(USAGE);
	process.exit(values.help ? 0 : 2);
}

type Step = { kind: string; arg: string };
const STEP_KINDS = new Set([
	"click",
	"click-text",
	"click-at",
	"drag",
	"press",
	"fill",
	"wait",
	"eval",
]);
const steps: Step[] = tokens.flatMap((t) =>
	t.kind === "option" && STEP_KINDS.has(t.name) && t.value !== undefined
		? [{ kind: t.name, arg: t.value }]
		: [],
);

const shotDir = join(import.meta.dir, "..", ".shots");
const base = (
	values.base ??
	process.env.SHOT_BASE ??
	"http://localhost:3000"
).replace(/\/+$/, "");
const role = values.as;
if (role && !(ROLES as readonly string[]).includes(role))
	die(`--as must be one of: ${ROLES.join(", ")}`);
let cookie = values.cookie;
if (role && !cookie) {
	const file = join(shotDir, `session-${role}`);
	if (!existsSync(file))
		die(
			`No saved session for "${role}": run \`bun run shot:login --data <data dir of the server> --role ${role}\``,
		);
	cookie = readFileSync(file, "utf8").trim();
}
const widths = (values.width ?? `${MOBILE_WIDTH},${DESKTOP_WIDTH}`)
	.split(",")
	.map(Number);
if (widths.some((w) => !(w >= 200 && w <= 4000)))
	die("--width takes pixel widths, e.g. 390,1440");
if (values.mode && values.mode !== "dark" && values.mode !== "light")
	die("--mode must be dark or light");
const height = values.height ? Number(values.height) : undefined;
if (height !== undefined && !(height >= 200 && height <= 4000))
	die("--height takes a pixel height, e.g. 900");

try {
	await fetch(base, { signal: AbortSignal.timeout(3000), redirect: "manual" });
} catch {
	die(`Server not reachable at ${base}. Start one, or pass --base.`, 3);
}
mkdirSync(shotDir, { recursive: true });
const browser = await launchBrowser().catch((e) =>
	die(e instanceof BrowserMissingError ? e.message : String(e), 3),
);

const firstLine = (e: unknown) =>
	(e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "";
const clip = (t: string, n = 300) =>
	t.length > n ? `${t.slice(0, n - 3)}...` : t;

async function runStep(page: Page, step: Step, printed: string[]) {
	const timeout = 5000;
	switch (step.kind) {
		case "click":
			await page.click(step.arg, { timeout });
			break;
		case "click-text":
			await page
				.getByRole("button", { name: step.arg, exact: true })
				.or(page.getByRole("link", { name: step.arg, exact: true }))
				.or(page.getByRole("tab", { name: step.arg, exact: true }))
				.first()
				.click({ timeout });
			break;
		case "click-at": {
			const [x, y] = step.arg.split(",").map(Number);
			if (!Number.isFinite(x) || !Number.isFinite(y))
				throw new Error(`--click-at takes x,y, got "${step.arg}"`);
			await page.mouse.click(x as number, y as number);
			// Out of the way, so hover tooltips don't cover the result.
			await page.mouse.move(0, 0);
			break;
		}
		case "drag": {
			const [from, to] = step.arg.split(" -> ").map((s) => s.trim());
			if (!from || !to)
				throw new Error(`--drag takes '<from> -> <to>', got "${step.arg}"`);
			const centre = async (selector: string) => {
				const box = await page
					.locator(selector)
					.first()
					.boundingBox({ timeout });
				if (!box) throw new Error(`--drag: ${selector} is not visible`);
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			};
			const a = await centre(from);
			const b = await centre(to);
			await page.mouse.move(a.x, a.y);
			await page.mouse.down();
			await page.mouse.move(b.x, b.y, { steps: 12 });
			await page.mouse.up();
			break;
		}
		case "press":
			await page.keyboard.press(step.arg);
			break;
		case "fill": {
			const at = fillSplit(step.arg);
			if (at < 1)
				throw new Error(`--fill takes selector=text, got "${step.arg}"`);
			await page.fill(step.arg.slice(0, at), step.arg.slice(at + 1), {
				timeout,
			});
			break;
		}
		case "wait":
			await page.waitForSelector(step.arg, { state: "visible", timeout });
			break;
		case "eval":
			printed.push(
				JSON.stringify(await page.evaluate(step.arg)) ?? "undefined",
			);
			break;
	}
	await settle(page);
}

/** Where `selector=text` splits: the first `=` outside the selector's [ ] and quotes. */
function fillSplit(arg: string): number {
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < arg.length; i++) {
		const c = arg[i];
		if (quote) {
			if (c === quote) quote = null;
		} else if (c === '"' || c === "'") quote = c;
		else if (c === "[") depth++;
		else if (c === "]") depth--;
		else if (c === "=" && depth === 0) return i;
	}
	return -1;
}

type Result = { text: string; file?: string; failed: boolean };

/**
 * The file name stem of each route: from the route, or `--name`. Routes whose stems would be the
 * same (`zoom=-1` and `zoom=1`) get a number, so no two shots write the same file.
 */
const slugs = new Map<string, string>();
{
	const used = new Map<string, number>();
	routes.forEach((route, i) => {
		const base =
			(values.name ??
				route
					.replace(/^https?:\/\/[^/]+/, "")
					.replace(/[^A-Za-z0-9]+/g, "-")
					.replace(/^-+|-+$/g, "")
					.toLowerCase()
					.slice(0, 80)) ||
			"root";
		const n = (used.get(base) ?? 0) + 1;
		used.set(base, n);
		slugs.set(
			route,
			n === 1 && !(values.name && routes.length > 1)
				? base
				: `${base}-${i + 1}`,
		);
	});
}

async function shoot(
	context: Awaited<ReturnType<typeof newContext>>,
	route: string,
	width: number,
): Promise<Result> {
	const url = route.startsWith("http")
		? route
		: base + (route.startsWith("/") ? route : `/${route}`);
	const slug = slugs.get(route) ?? "root";
	const file = join(
		shotDir,
		`${slug || "root"}-${width}${role ? `-${role}` : ""}${values.mode ? `-${values.mode}` : ""}${values.style ? `-${values.style}` : ""}.png`,
	);
	rmSync(file, { force: true });
	const page = await context.newPage();
	const issues = trackIssues(page);
	const problems: string[] = [];
	const printed: string[] = [];
	let status = 0;
	let title = "";
	const started = Date.now();
	try {
		const res = await page.goto(url, { waitUntil: "load", timeout: 15_000 });
		status = res?.status() ?? 0;
		await settle(page);
		for (const step of steps) await runStep(page, step, printed);
		title = await page.title();
		await page.screenshot({
			path: file,
			fullPage: values.full,
			animations: "disabled",
			timeout: 10_000,
		});
	} catch (err) {
		problems.push(`failed: ${firstLine(err)}`);
	}
	if (status === 0 || status >= 400)
		problems.push(`HTTP status ${status || "none"}`);
	problems.push(...issues.errors());
	await page.close();
	const ms = Date.now() - started;
	return {
		text: [
			`${problems.length ? "✗" : "✓"} ${route} @${width}px${role ? ` as ${role}` : ""}  ${status || "-"}  ${JSON.stringify(title)}  ${ms} ms`,
			...printed.map((p) => `    = ${clip(p)}`),
			...problems.map((p) => `    ✗ ${clip(p)}`),
		].join("\n"),
		file: existsSync(file) ? file : undefined,
		failed: problems.length > 0,
	};
}

const results = (
	await Promise.all(
		widths.map(async (width) => {
			const context = await newContext(browser, {
				base,
				width,
				height,
				cookie,
				readOnly: !values.write,
				mode: values.mode as "dark" | "light" | undefined,
				style: values.style,
			});
			const out = await mapLimit(routes, 3, (r) => shoot(context, r, width));
			await context.close();
			return out;
		}),
	)
).flat();
await closeBrowser(browser);

for (const r of results) console.log(r.text);
console.log("\nScreenshots:");
for (const r of results)
	if (r.file) console.log(`  ${relative(process.cwd(), r.file)}`);
const failed = results.filter((r) => r.failed).length;
console.log(
	`\n${failed ? "FAILED" : "OK"}: ${failed} of ${results.length} page views with errors`,
);
process.exit(failed ? 1 : 0);
