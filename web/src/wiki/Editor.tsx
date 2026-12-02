import { ErrorBox, Field, Loading, Segmented } from "@aomc-server/block-ui";
import { formatTime } from "@aomc-server/block-ui/format";
import { useDebounced } from "@aomc-server/block-ui/hooks";
import {
	findTable,
	findTables,
	isPlayerTitle,
	PLAYER_PREFIX,
	parseBody,
	slugOf,
	titleError,
	titleOfSlug,
} from "@blockmap/shared/wiki";
import type { WikiConflict, WikiPage } from "@blockmap/shared/wikiApi";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import { api, attempt, loginUrl, showNotice } from "../api";
import { readOnly, user } from "../state";
import { DeletedNotice, LICENCE_URL } from "./Article";
import { restorePage } from "./actions";
import {
	applyDirective,
	applyLink,
	type Edit,
	findTrigger,
	matchDirectives,
	type Trigger,
} from "./autocomplete";
import { BlockBuilder, type BuildableName } from "./BlockBuilder";
import { pictureSource } from "./blocks";
import { Content } from "./Content";
import { DiffView } from "./Diff";
import { useWikiPage, wikiWritable } from "./data";
import { clearDraft, type Draft, loadDraft, saveDraft } from "./draft";
import { ImageDialog, WikiLinkDialog } from "./EditorDialogs";
import { EditorToolbar, type ToolAction } from "./EditorToolbar";
import { editorFullWidth, setEditorFullWidth } from "./editorLayout";
import { WikiFrame, WikiLink } from "./Frame";
import { readFrontMatter } from "./frontMatter";
import { altFromName, imageFiles, nameOf, uploadImage } from "./images";
import { reloadWiki, wikiTick } from "./live";
import { PropertiesForm } from "./PropertiesForm";
import { type DirectiveDefinition, directiveDefinitions } from "./registry";
import { pageHref } from "./route";
import { goto } from "./router";
import { type Anchor, offsetTops, syncedScroll } from "./scrollSync";
import { applyToSource, selectionOf } from "./source";
import { TableBuilder } from "./TableBuilder";
import {
	atCaret,
	bold,
	containerBlock,
	continueList,
	heading,
	image,
	indentList,
	insertBlock,
	insertInline,
	italic,
	link,
	prefixLines,
	type Sel,
	selectedText,
	wikiLink,
} from "./toolbar";
import { usePageExistence } from "./usePageExistence";
import "./editor.css";

type Choice =
	| { kind: "link"; title: string; shown?: string }
	| {
			kind: "directive";
			name: string;
			title: string;
			description: string;
			colons: 1 | 2 | 3;
	  };

type Conflict = { current: WikiPage; reason: "changed" | "deleted" };

type View = "write" | "preview" | "split";
const VIEW_NAMES: Record<View, string> = {
	write: "Write",
	preview: "Preview",
	split: "Split",
};

type Dialog =
	| { kind: "wikiLink"; selected: string }
	| { kind: "image" }
	| { kind: "table"; found: ReturnType<typeof findTable> }
	| { kind: "block"; name: BuildableName };

const BUILDABLE: readonly string[] = ["features", "pages", "map", "count"];

type FormState = {
	slug: string;
	title: string;
	body: string;
	comment: string;
	base: number | null;
	dirty: boolean;
};

/** Keeps what is being written, for the browser to restore after a reload (W7.3). */
function writeDraft(s: FormState) {
	if (!s.dirty) {
		clearDraft(s.slug);
		return;
	}
	const draft: Draft = {
		title: s.title,
		body: s.body,
		comment: s.comment,
		baseRevisionId: s.base,
		savedAt: Date.now(),
	};
	saveDraft(s.slug, draft);
}

const WIDE = "(min-width: 1000px)";

/** Whether the screen is wide enough to show the source and the preview side by side. */
function useWide(): boolean {
	const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
	useEffect(() => {
		const query = matchMedia(WIDE);
		const onChange = () => setWide(query.matches);
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	return wide;
}

/** The first line of a container's example (`:::note[Remember]`), and the text between its lines. */
const openingOf = (example: string) => example.split("\n")[0] ?? "";
const contentOf = (example: string) =>
	example.split("\n").slice(1, -1).join("\n");

/** The editor of /wiki/<slug>/edit: a page to change, or a page to create. */
export function EditorRoute({ slug }: { slug: string }) {
	const state = useWikiPage(slug, false);
	const data = state.data;
	if (!wikiWritable.value) {
		return (
			<WikiFrame title={titleOfSlug(slugOf(slug))}>
				<section class="page-section">
					{readOnly.value ? (
						<p>The wiki is read-only while the map is in maintenance.</p>
					) : user.value ? (
						<p>Only editors can change pages.</p>
					) : (
						<>
							<p>Log in to edit pages.</p>
							<a class="btn primary" href={loginUrl()}>
								Log in with Discord
							</a>
						</>
					)}
				</section>
			</WikiFrame>
		);
	}
	if (data === null)
		return (
			<WikiFrame title={titleOfSlug(slugOf(slug))} wide>
				{state.error ? (
					<ErrorBox message={state.error} onRetry={state.reload} />
				) : (
					<Loading />
				)}
			</WikiFrame>
		);
	if (!data.found) return <EditorForm key={slug} slug={slug} page={null} />;
	if (data.page.deleted)
		return (
			<WikiFrame title={data.page.title} wide>
				<DeletedNotice page={data.page} onRestored={state.reload} />
			</WikiFrame>
		);
	return <EditorForm key={slug} slug={slug} page={data.page} />;
}

function EditorForm(props: { slug: string; page: WikiPage | null }) {
	const { slug, page } = props;
	const isNew = page === null;
	const baseTitle = isNew ? titleOfSlug(slugOf(slug)) : page.title;
	const baseBody = page?.body ?? "";
	const [saved] = useState(() => loadDraft(slug));
	const [title, setTitle] = useState(saved?.title ?? baseTitle);
	const [body, setBody] = useState(saved?.body ?? baseBody);
	// The source box holds the text; the properties above it are the front matter block.
	const text = useMemo(() => readFrontMatter(body).rest, [body]);
	const [comment, setComment] = useState(saved?.comment ?? "");
	const [base, setBase] = useState<number | null>(
		page ? (saved?.baseRevisionId ?? page.revisionId) : null,
	);
	const [restored, setRestored] = useState(saved !== null);
	const [conflict, setConflict] = useState<Conflict | null>(null);
	/** A newer version someone saved since the page was opened. */
	const [latest, setLatest] = useState<WikiPage | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [errorSlug, setErrorSlug] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [trigger, setTrigger] = useState<Trigger | null>(null);
	const [choices, setChoices] = useState<Choice[]>([]);
	const [active, setActive] = useState(0);
	const wide = useWide();
	const [view, setView] = useState<View>(() =>
		matchMedia(WIDE).matches ? "split" : "write",
	);
	const shown: View = view === "split" && !wide ? "write" : view;
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const area = useRef<HTMLTextAreaElement>(null);
	const finished = useRef(false);
	const listId = useId();
	const hintId = useId();
	// A player's page is titled with their name, which the server keeps.
	const playerPage = page !== null && isPlayerTitle(page.title);

	const tick = wikiTick.value;

	const problem = titleError(title.trim(), {
		player: page !== null && isPlayerTitle(page.title) && title === page.title,
	});
	const dirty = title !== baseTitle || body !== baseBody || comment !== "";
	const form: FormState = { slug, title, body, comment, base, dirty };
	const latestForm = useRef(form);
	latestForm.current = form;

	useEffect(() => {
		const timer = setTimeout(() => writeDraft(latestForm.current), 400);
		return () => clearTimeout(timer);
	}, [title, body, comment, base, dirty]);

	useEffect(
		() => () => {
			if (!finished.current) writeDraft(latestForm.current);
		},
		[],
	);

	// Someone else saved in the meantime: say so, without touching the text (the save merges).
	const pageSlug = page?.slug;
	useEffect(() => {
		if (pageSlug === undefined) return;
		let stale = false;
		void attempt(() =>
			api.api.wiki.pages[":slug"].$get({ param: { slug: pageSlug } }),
		).then((res) => {
			if (!stale && res.ok)
				setLatest(res.body.revisionId !== base ? res.body : null);
		});
		return () => {
			stale = true;
		};
	}, [pageSlug, base, tick]);

	// Completions: pages for `[[`, directive names for `:`, `::` and `:::`.
	useEffect(() => {
		if (!trigger || trigger.query.trim() === "") {
			setChoices([]);
			return;
		}
		if (trigger.kind === "directive") {
			const colons = trigger.colons;
			setChoices(
				matchDirectives(directiveDefinitions(), trigger.query, colons)
					.slice(0, 8)
					.map((d) => ({
						kind: "directive",
						name: d.name,
						title: d.title,
						description: d.description,
						colons,
					})),
			);
			return;
		}
		const q = trigger.query.trim();
		let stale = false;
		// "Player:" (or part of it) asks for players only; otherwise pages first, then players.
		const playerQuery = /^p(?:l(?:a(?:y(?:e(?:r(?::(.*))?)?)?)?)?)?$/i.exec(q);
		const name = playerQuery?.[1] ?? q;
		const timer = setTimeout(() => {
			void Promise.all([
				playerQuery?.[1] !== undefined
					? null
					: attempt(() =>
							api.api.wiki.pages.$get({ query: { q, limit: "6" } }),
						),
				name.trim() === "" && playerQuery?.[1] === undefined
					? null
					: attempt(() =>
							api.api.players.$get({ query: { q: name.trim(), limit: "5" } }),
						),
			]).then(([pages, players]) => {
				if (stale) return;
				// A player is linked with their UUID, so the link stays theirs through a rename.
				const found: Choice[] = [
					...(pages?.ok
						? pages.body.pages
								.filter((p) => !isPlayerTitle(p.title))
								.map((p) => ({ kind: "link" as const, title: p.title }))
						: []),
					...(players?.ok
						? players.body.players.map((p) => ({
								kind: "link" as const,
								title: `${PLAYER_PREFIX}${p.name}?uuid=${p.uuid}`,
								shown: `${PLAYER_PREFIX}${p.name}`,
							}))
						: []),
				];
				setChoices(found.slice(0, 8));
			});
		}, 200);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [trigger]);

	const current = choices.length > 0 ? active % choices.length : 0;

	/**
	 * Changes the source at the selection, as one edit the browser can undo. Typing suggestions
	 * stop: the edit is complete.
	 */
	const run = (fn: (s: Sel) => Sel) => {
		const el = area.current;
		if (!el) return;
		applyToSource(el, fn(selectionOf(el)));
		setTrigger(null);
		setChoices([]);
	};

	const runTool = (action: ToolAction) => {
		switch (action) {
			case "bold":
				return run(bold);
			case "italic":
				return run(italic);
			case "heading":
				return run(heading);
			case "link":
				return run(link);
			case "list":
				return run((s) => prefixLines(s, "- "));
			case "quote":
				return run((s) => prefixLines(s, "> "));
			case "table": {
				const el = area.current;
				setDialog({
					kind: "table",
					found: el ? findTable(el.value, el.selectionStart) : null,
				});
				return;
			}
			case "wikiLink": {
				const el = area.current;
				setDialog({
					kind: "wikiLink",
					selected: el ? selectedText(selectionOf(el)) : "",
				});
				return;
			}
			case "image":
				setDialog({ kind: "image" });
				return;
		}
	};

	/** A block from the menu: a form for a data block, or the text box (around the selection). */
	const pickBlock = (def: DirectiveDefinition) => {
		if (BUILDABLE.includes(def.name)) {
			setDialog({ kind: "block", name: def.name as BuildableName });
			return;
		}
		if (def.forms.includes("container")) {
			const opening = openingOf(def.example);
			const placeholder = contentOf(def.example);
			run((s) => containerBlock(s, opening, placeholder));
			return;
		}
		run((s) => insertBlock(atCaret(s), def.example));
	};

	/** Inserts what a dialog made, then gives the source the focus back. */
	const inserted = (change: (s: Sel) => Sel) => {
		setDialog(null);
		run(change);
		requestAnimationFrame(() => area.current?.focus());
	};

	const accept = (i: number) => {
		const choice = choices[i];
		if (!choice || !trigger) return;
		let next: Edit | null = null;
		if (choice.kind === "link") next = applyLink(text, trigger, choice.title);
		else if (trigger.kind === "directive")
			next = applyDirective(text, trigger, choice.name);
		if (!next) return;
		const el = area.current;
		if (el)
			applyToSource(el, {
				text: next.text,
				start: next.caret,
				end: next.caret,
			});
		else setBody(withText(body, next.text));
		setTrigger(null);
		setChoices([]);
	};

	const onSource = (el: HTMLTextAreaElement) => {
		setBody(withText(body, el.value));
		setTrigger(findTrigger(el.value, el.selectionStart));
		setActive(0);
	};

	/**
	 * Pictures pasted or dropped in the text: each goes to the wiki's pictures, with a note in the
	 * text where it will be while it uploads, which becomes the picture.
	 */
	const uploadInto = async (files: File[]) => {
		for (const file of files) {
			const marker = `![Uploading ${nameOf(file)}…]()`;
			run((s) => insertInline(s, marker));
			const res = await uploadImage(file);
			const el = area.current;
			if (!el) return;
			const at = el.value.indexOf(marker);
			if (at < 0) continue;
			const md = res.ok
				? pictureSource(res.image.url, altFromName(res.image.name))
				: "";
			const caret = at + md.length;
			applyToSource(el, {
				text: el.value.slice(0, at) + md + el.value.slice(at + marker.length),
				start: caret,
				end: caret,
			});
			if (!res.ok) showNotice(res.error, "error");
		}
	};

	const onSourceKey = (e: KeyboardEvent) => {
		const mod = e.ctrlKey || e.metaKey;
		if (mod && !e.altKey) {
			const key = e.key.toLowerCase();
			if (key === "s") {
				e.preventDefault();
				void save();
				return;
			}
			if (key === "b" || key === "i" || key === "k") {
				e.preventDefault();
				if (key === "b") run(bold);
				else if (key === "i") run(italic);
				else run(link);
				return;
			}
		}
		if (choices.length === 0) {
			const el = area.current;
			if (!el || e.altKey || mod) return;
			const next =
				e.key === "Enter" && !e.shiftKey
					? continueList(selectionOf(el))
					: e.key === "Tab"
						? indentList(selectionOf(el), e.shiftKey)
						: null;
			if (next) {
				e.preventDefault();
				applyToSource(el, next);
			}
			return;
		}
		if (e.key === "ArrowDown") {
			e.preventDefault();
			setActive((i) => (i + 1) % choices.length);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setActive((i) => (i - 1 + choices.length) % choices.length);
		} else if (e.key === "Enter" || e.key === "Tab") {
			e.preventDefault();
			accept(current);
		} else if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			setChoices([]);
			setTrigger(null);
		}
	};

	const save = async () => {
		if (saving || problem !== null) return;
		const t = title.trim();
		setSaving(true);
		setError(null);
		setErrorSlug(null);
		const res =
			page === null
				? await attempt(() =>
						api.api.wiki.pages.$post({ json: { title: t, body, comment } }),
					)
				: await attempt(() =>
						api.api.wiki.pages[":slug"].$put({
							param: { slug: page.slug },
							json: {
								baseRevisionId: base ?? page.revisionId,
								title: t,
								body,
								comment,
							},
						}),
					);
		setSaving(false);
		if (res.ok) {
			finished.current = true;
			clearDraft(slug);
			showNotice("Saved.");
			reloadWiki();
			goto(pageHref(res.body.slug), true);
			return;
		}
		const detail = res.detail as WikiConflict | null;
		if (res.status === 409 && detail) {
			if (detail.reason === "title_taken") {
				setError(
					`Another page already has the title “${titleOfSlug(detail.slug)}”.`,
				);
				setErrorSlug(detail.slug);
			} else {
				setConflict({ current: detail.current, reason: detail.reason });
				setBase(detail.current.revisionId);
			}
			return;
		}
		setError(res.error);
	};

	const useNewer = () => {
		if (!conflict) return;
		setTitle(conflict.current.title);
		setBody(conflict.current.body);
		setBase(conflict.current.revisionId);
		setConflict(null);
	};
	const keepMine = () => {
		if (!conflict) return;
		setBase(conflict.current.revisionId);
		setConflict(null);
	};
	const compare = () => {
		if (latest)
			setConflict({
				current: latest,
				reason: latest.deleted ? "deleted" : "changed",
			});
	};
	const discard = () => {
		setTitle(baseTitle);
		setBody(baseBody);
		setComment("");
		setBase(page?.revisionId ?? null);
		setConflict(null);
		setLatest(null);
		setError(null);
		setRestored(false);
		clearDraft(slug);
	};

	const previewBody = useDebounced(body, 250);
	const previewParsed = useMemo(() => parseBody(previewBody), [previewBody]);
	// The table blocks of the text (as last previewed), for the Table button to say "Edit table".
	const previewTables = useMemo(
		() => findTables(readFrontMatter(previewBody).rest),
		[previewBody],
	);
	// The same function while typing, so that the preview is not drawn again for each key.
	const latestText = useRef({ text, previewTables });
	latestText.current = { text, previewTables };
	const editTable = useCallback((offset: number) => {
		const { text, previewTables } = latestText.current;
		const index = previewTables.findIndex((t) => t.from === offset);
		const found = findTables(text)[index];
		if (found) setDialog({ kind: "table", found });
	}, []);
	// The bars' heights, so that the text and the preview fill the window between them.
	useEffect(() => {
		const root = document.documentElement.style;
		const bars = {
			"--page-head-h": ".page-head",
			"--editor-bar-h": ".editor-bar",
			"--editor-savebar-h": ".editor-savebar",
		};
		const measure = () => {
			for (const [name, selector] of Object.entries(bars)) {
				const box = document.querySelector(selector)?.getBoundingClientRect();
				root.setProperty(name, `${box?.height ?? 0}px`);
			}
		};
		measure();
		const observer = new ResizeObserver(measure);
		for (const el of document.querySelectorAll(Object.values(bars).join(",")))
			observer.observe(el);
		return () => {
			observer.disconnect();
			for (const name of Object.keys(bars)) root.removeProperty(name);
		};
	}, []);

	const previewPane = useRef<HTMLElement>(null);

	// Side by side, each pane follows the other: every block and table row of the preview is lined
	// up with where it starts in the text.
	const anchors = useRef<Anchor[]>([]);
	// The scroll this code made, so that the pane it moved does not move the other back.
	const moved = useRef<{ pane: Element; top: number } | null>(null);
	const follow = useCallback(
		(from: "source" | "preview") => {
			const el = area.current;
			const pane = previewPane.current;
			if (!el || !pane || shown !== "split") return;
			const [source, target] = from === "source" ? [el, pane] : [pane, el];
			const last = moved.current;
			if (last?.pane === source && Math.abs(source.scrollTop - last.top) < 2) {
				moved.current = null;
				return;
			}
			const pairs =
				from === "source"
					? anchors.current
					: anchors.current.map((a) => ({
							source: a.preview,
							preview: a.source,
						}));
			// Lined up at the top of what shows: the toolbar may cover the top of both.
			const covered =
				Number.parseFloat(pane.style.getPropertyValue("--covered")) || 0;
			const top = Math.round(
				syncedScroll(
					source.scrollTop + covered,
					pairs,
					source.scrollHeight - source.clientHeight + covered,
					target.scrollHeight - target.clientHeight + covered,
				) - covered,
			);
			if (Math.abs(target.scrollTop - top) < 1) return;
			moved.current = { pane: target, top };
			target.scrollTop = top;
		},
		[shown],
	);
	useEffect(() => {
		const el = area.current;
		const pane = previewPane.current;
		if (!el || !pane || shown !== "split") return;
		const measure = () => {
			const marked = [...pane.querySelectorAll<HTMLElement>("[data-src]")];
			const offsets = marked.map((m) => Number(m.dataset.src));
			const sources = offsetTops(el, offsets);
			const paneTop = pane.getBoundingClientRect().top - pane.scrollTop;
			anchors.current = marked.map((m, i) => ({
				source: (sources[i] ?? 0) - SYNC_MARGIN,
				preview: m.getBoundingClientRect().top - paneTop - SYNC_MARGIN,
			}));
			follow("source");
		};
		const frame = requestAnimationFrame(measure);
		const observer = new ResizeObserver(measure);
		// The preview's content settles after it is drawn (links checked, pictures loaded), and
		// parts come and go (the list of missing pages).
		const watch = () => {
			observer.disconnect();
			observer.observe(el);
			for (const child of pane.children) observer.observe(child);
		};
		watch();
		const added = new MutationObserver(() => {
			watch();
			measure();
		});
		added.observe(pane, { childList: true });
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			added.disconnect();
		};
	}, [previewParsed, shown, follow]);

	// When the page is scrolled past the top of the panes, the stuck toolbar covers their top: what
	// sticks in the preview (Edit table) goes below it.
	useEffect(() => {
		const pane = previewPane.current;
		if (!pane || shown === "write") return;
		const update = () => {
			const bar = document
				.querySelector(".editor-bar")
				?.getBoundingClientRect();
			const covered = bar
				? Math.max(0, Math.round(bar.bottom - pane.getBoundingClientRect().top))
				: 0;
			if (pane.style.getPropertyValue("--covered") === `${covered}px`) return;
			pane.style.setProperty("--covered", `${covered}px`);
			follow("source");
		};
		update();
		window.addEventListener("scroll", update, { passive: true });
		window.addEventListener("resize", update);
		return () => {
			window.removeEventListener("scroll", update);
			window.removeEventListener("resize", update);
		};
	}, [shown, follow]);
	const [caret, setCaret] = useState(-1);
	useEffect(() => {
		const track = () => {
			const el = area.current;
			if (el && document.activeElement === el) setCaret(el.selectionStart);
		};
		document.addEventListener("selectionchange", track);
		return () => document.removeEventListener("selectionchange", track);
	}, []);
	const inTable =
		caret >= 0 && previewTables.some((t) => caret >= t.from && caret <= t.to);
	const exists = usePageExistence(previewParsed.links.map((l) => l.slug));
	const missing = [
		...new Set(
			previewParsed.links
				.filter((l) => exists(l.slug) === false)
				.map((l) => l.slug),
		),
	];

	const saveLabel = conflict
		? "Save merged version"
		: isNew
			? "Create page"
			: "Save page";

	const views: View[] = wide
		? ["write", "preview", "split"]
		: ["write", "preview"];

	return (
		<WikiFrame
			title={
				isNew
					? `New page: ${baseTitle}`
					: playerPage
						? `Edit ${page.title.slice(PLAYER_PREFIX.length)}'s page`
						: `Edit ${page.title}`
			}
			article={{ slug, view: "edit", page }}
			wide
			full={editorFullWidth.value}
		>
			<form
				class="wiki-editor"
				aria-label={isNew ? "New page" : "Edit page"}
				onSubmit={(e) => {
					e.preventDefault();
					void save();
				}}
			>
				{restored && saved && (
					<div class="wiki-notice" role="status">
						<p>
							Restored your unsaved changes from {formatTime(saved.savedAt)}.
						</p>
						<button type="button" class="btn small" onClick={discard}>
							Discard them
						</button>
					</div>
				)}
				{latest && !conflict && (
					<div class="wiki-notice" role="status">
						<p>
							{latest.deleted
								? "This page was deleted while you were editing."
								: `${latest.author.username} saved a newer version ${formatTime(latest.updatedAt)}.`}{" "}
							Saving shows the newer version, so you can combine it with yours.
						</p>
						<button type="button" class="btn small" onClick={compare}>
							Compare
						</button>
					</div>
				)}
				{conflict && (
					<section
						class="wiki-conflict"
						role="alert"
						aria-label="Newer version"
					>
						{conflict.reason === "deleted" ? (
							<>
								<p>
									This page was deleted while you were editing. Restore it to
									save your changes.
								</p>
								{conflict.current.canDelete && (
									<button
										type="button"
										class="btn primary"
										onClick={async () => {
											const restoredPage = await restorePage(slug);
											if (restoredPage) {
												setBase(restoredPage.revisionId);
												setConflict(null);
											}
										}}
									>
										Restore the page
									</button>
								)}
							</>
						) : (
							<>
								<p>
									{conflict.current.author.username} saved a newer version{" "}
									{formatTime(conflict.current.updatedAt)}. The differences from
									your text are below. Combine them in the source, then save
									again, or take one of the two versions.
								</p>
								{conflict.current.title !== title.trim() && (
									<p>
										Its title is <strong>{conflict.current.title}</strong>.
									</p>
								)}
								<DiffView
									a={body}
									b={conflict.current.body}
									aLabel="Your text"
									bLabel="Newer version"
								/>
								<div class="group">
									<button type="button" class="btn" onClick={useNewer}>
										Use the newer version
									</button>
									<button type="button" class="btn" onClick={keepMine}>
										Keep my text
									</button>
								</div>
							</>
						)}
					</section>
				)}
				{error && (
					<p class="error-text" role="alert">
						{error}
						{errorSlug && (
							<>
								{" "}
								<WikiLink href={pageHref(errorSlug)}>Open that page</WikiLink>
							</>
						)}
					</p>
				)}

				<section class="editor-section" aria-label="Title" hidden={playerPage}>
					<Field
						label="Title"
						hint={
							isNew
								? "Shown at the top of the page, and what [[links]] point to."
								: "Changing the title renames the page and keeps the old name as a redirect."
						}
					>
						<input
							type="text"
							class="editor-title-input"
							value={title}
							maxLength={200}
							aria-invalid={problem !== null}
							autocomplete="off"
							onInput={(e) => setTitle(e.currentTarget.value)}
						/>
					</Field>
					{problem && <p class="error-text">{problem}</p>}
				</section>

				<PropertiesForm body={body} onChange={setBody} />

				<section class="editor-section editor-content" aria-label="Text">
					<div class="editor-box" data-view={shown}>
						<div class="editor-bar">
							{shown !== "preview" ? (
								<EditorToolbar
									defs={directiveDefinitions()}
									onRun={runTool}
									onPick={pickBlock}
									inTable={inTable}
								/>
							) : (
								<span class="editor-bar-note">Preview of the page</span>
							)}
							<div class="editor-bar-end">
								<Segmented
									label="View"
									options={views}
									names={VIEW_NAMES}
									value={shown}
									onChange={setView}
									small
								/>
								<span class="editor-bar-sep" aria-hidden="true" />
								<button
									type="button"
									class="btn small editor-tool editor-tool-text editor-width-toggle"
									aria-pressed={editorFullWidth.value}
									title={
										editorFullWidth.value
											? "Back to the usual width"
											: "Use the whole width of the window"
									}
									onClick={() => setEditorFullWidth(!editorFullWidth.value)}
								>
									{editorFullWidth.value ? "Narrower" : "Wider"}
								</button>
								<a
									class="btn small editor-tool editor-tool-text"
									href="/wiki/Special:Help#formatting"
									target="_blank"
									rel="noopener"
									title="Formatting help (opens in a new tab)"
								>
									Help
								</a>
							</div>
						</div>

						<div class="wiki-editor-panes" data-view={shown}>
							<div class="wiki-pane wiki-source" hidden={shown === "preview"}>
								<textarea
									ref={area}
									class="wiki-source-text"
									value={text}
									aria-label="Text of the page, in Markdown"
									aria-describedby={hintId}
									spellcheck={true}
									aria-autocomplete="list"
									aria-controls={choices.length > 0 ? listId : undefined}
									aria-activedescendant={
										choices.length > 0 ? `${listId}-${current}` : undefined
									}
									onInput={(e) => onSource(e.currentTarget)}
									onScroll={() => follow("source")}
									onClick={(e) =>
										setTrigger(
											findTrigger(
												e.currentTarget.value,
												e.currentTarget.selectionStart,
											),
										)
									}
									onKeyDown={(e) => onSourceKey(e)}
									onPaste={(e) => {
										const files = imageFiles(e.clipboardData?.files);
										if (files.length === 0) return;
										e.preventDefault();
										void uploadInto(files);
									}}
									onDrop={(e) => {
										const files = imageFiles(e.dataTransfer?.files);
										if (files.length === 0) return;
										e.preventDefault();
										const el = e.currentTarget;
										el.focus();
										void uploadInto(files);
									}}
								/>
								{choices.length > 0 && (
									<div
										id={listId}
										class="wiki-suggest"
										role="listbox"
										aria-label="Suggestions"
									>
										{choices.map((c, i) => (
											<div
												key={c.kind === "link" ? `l:${c.title}` : `d:${c.name}`}
												id={`${listId}-${i}`}
												role="option"
												tabIndex={-1}
												aria-selected={i === current}
												class={i === current ? "active" : undefined}
												onMouseDown={(e) => {
													e.preventDefault();
													accept(i);
												}}
											>
												{c.kind === "link" ? (
													`[[${c.shown ?? c.title}]]`
												) : (
													<>
														{`${":".repeat(c.colons)}${c.name}`}
														<span class="muted"> {c.title}</span>
														<span class="muted"> · {c.description}</span>
													</>
												)}
											</div>
										))}
									</div>
								)}
							</div>

							<section
								ref={previewPane}
								class="wiki-pane wiki-preview"
								onScroll={() => follow("preview")}
								aria-label="Preview"
								hidden={shown === "write"}
							>
								{missing.length > 0 && (
									<div class="wiki-missing-list" role="note">
										<p>These pages don't exist yet:</p>
										<ul>
											{missing.map((s) => (
												<li key={s}>
													<WikiLink href={pageHref(s, "edit")}>
														Create “{titleOfSlug(s)}”
													</WikiLink>
												</li>
											))}
										</ul>
									</div>
								)}
								<Content
									body={previewBody}
									parsed={previewParsed}
									editor
									markSource
									onEditTable={editTable}
								/>
							</section>
						</div>
					</div>
					<p id={hintId} class="hint editor-source-hint">
						Markdown. Type <code>[[</code> to link a page and <code>:</code> to
						add a block; paste or drop a picture to add it. Ctrl+B, Ctrl+I and
						Ctrl+K format the selection; Enter continues a list and Tab indents
						it.
					</p>
				</section>

				<div class="editor-savebar">
					<span
						class={dirty ? "editor-state dirty" : "editor-state"}
						role="status"
					>
						{dirty ? "Unsaved changes" : "No changes"}
					</span>
					<input
						type="text"
						value={comment}
						maxLength={300}
						autocomplete="off"
						aria-label="Summary of the change"
						placeholder="Summary of the change, for the history (optional)"
						onInput={(e) => setComment(e.currentTarget.value)}
					/>
					<div class="group">
						<WikiLink href={pageHref(slug)} class="btn">
							Cancel
						</WikiLink>
						<button
							type="submit"
							class="btn primary"
							disabled={saving || problem !== null}
						>
							{saveLabel}
						</button>
					</div>
				</div>
				<p class="muted editor-licence">
					Your text is published under the{" "}
					<a href={LICENCE_URL} target="_blank" rel="noopener noreferrer">
						Creative Commons Attribution-ShareAlike 4.0
					</a>{" "}
					licence (CC BY-SA 4.0). Unsaved changes are kept in this browser until
					you save or discard them.
				</p>
			</form>

			{dialog?.kind === "wikiLink" && (
				<WikiLinkDialog
					selected={dialog.selected}
					onInsert={(t, label) => inserted((s) => wikiLink(s, t, label))}
					onClose={() => setDialog(null)}
				/>
			)}
			{dialog?.kind === "image" && (
				<ImageDialog
					onInsert={(url, alt, look) =>
						inserted((s) => image(s, url, alt, look))
					}
					onClose={() => setDialog(null)}
				/>
			)}
			{dialog?.kind === "table" && (
				<TableBuilder
					table={dialog.found?.table ?? null}
					onSave={(source) => {
						const found = dialog.found;
						inserted((s) =>
							found
								? {
										text:
											s.text.slice(0, found.from) +
											source +
											s.text.slice(found.to),
										start: found.from,
										end: found.from + source.length,
									}
								: insertBlock(atCaret(s), source),
						);
					}}
					onClose={() => setDialog(null)}
				/>
			)}
			{dialog?.kind === "block" && (
				<BlockBuilder
					name={dialog.name}
					onInsert={(source) =>
						inserted((s) =>
							source.startsWith("::")
								? insertBlock(atCaret(s), source)
								: insertInline(s, source),
						)
					}
					onClose={() => setDialog(null)}
				/>
			)}
		</WikiFrame>
	);
}

/** How far below the top of a pane the blocks are lined up. */
const SYNC_MARGIN = 8;

/** The body with its text (everything after the properties) replaced. */
function withText(body: string, text: string): string {
	const { properties } = readFrontMatter(body);
	if (properties.length === 0) return text;
	return `---\n${properties.map((p) => `${p.key}: ${p.value}`).join("\n")}\n---\n${text}`;
}
