import { ErrorBox, Field, Loading } from "@aomc-server/block-ui";
import { formatTime } from "@aomc-server/block-ui/format";
import { useDebounced } from "@aomc-server/block-ui/hooks";
import {
	parseBody,
	slugOf,
	titleError,
	titleOfSlug,
} from "@blockmap/shared/wiki";
import type { WikiConflict, WikiPage } from "@blockmap/shared/wikiApi";
import {
	useEffect,
	useId,
	useLayoutEffect,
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
import { Content } from "./Content";
import { DiffView } from "./Diff";
import { useWikiPage, wikiWritable } from "./data";
import { clearDraft, type Draft, loadDraft, saveDraft } from "./draft";
import { WikiFrame, WikiLink } from "./Frame";
import { reloadWiki, wikiTick } from "./live";
import { directiveDefinitions } from "./registry";
import { pageHref } from "./route";
import { goto } from "./router";
import { usePageExistence } from "./usePageExistence";

type Choice =
	| { kind: "link"; title: string }
	| { kind: "directive"; name: string; colons: 1 | 2 | 3 };

type Conflict = { current: WikiPage; reason: "changed" | "deleted" };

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

/** The editor of /wiki/<slug>/edit: a page to change, or a page to create. */
export function EditorRoute({ slug }: { slug: string }) {
	const state = useWikiPage(slug, false);
	const data = state.data;
	const back = { href: pageHref(slug), label: "Page" };
	if (!wikiWritable.value) {
		return (
			<WikiFrame title={titleOfSlug(slugOf(slug))} back={back}>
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
			<WikiFrame title={titleOfSlug(slugOf(slug))} back={back} wide>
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
			<WikiFrame title={data.page.title} back={back} wide>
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
	const area = useRef<HTMLTextAreaElement>(null);
	const pendingCaret = useRef<number | null>(null);
	const finished = useRef(false);
	const listId = useId();
	const previewId = useId();
	const tick = wikiTick.value;

	const problem = titleError(title.trim());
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
					.map((d) => ({ kind: "directive", name: d.name, colons })),
			);
			return;
		}
		const q = trigger.query.trim();
		let stale = false;
		const timer = setTimeout(() => {
			void attempt(() =>
				api.api.wiki.pages.$get({ query: { q, limit: "8" } }),
			).then((res) => {
				if (!stale && res.ok)
					setChoices(
						res.body.pages.map((p) => ({ kind: "link", title: p.title })),
					);
			});
		}, 200);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [trigger]);

	useLayoutEffect(() => {
		const caret = pendingCaret.current;
		const el = area.current;
		if (caret === null || !el) return;
		pendingCaret.current = null;
		el.focus();
		el.setSelectionRange(caret, caret);
	}, [body]);

	const current = choices.length > 0 ? active % choices.length : 0;

	const accept = (i: number) => {
		const choice = choices[i];
		if (!choice || !trigger) return;
		let edit: Edit | null = null;
		if (choice.kind === "link") edit = applyLink(body, trigger, choice.title);
		else if (trigger.kind === "directive")
			edit = applyDirective(body, trigger, choice.name);
		if (!edit) return;
		setBody(edit.text);
		pendingCaret.current = edit.caret;
		setTrigger(null);
		setChoices([]);
	};

	const onSource = (el: HTMLTextAreaElement) => {
		setBody(el.value);
		setTrigger(findTrigger(el.value, el.selectionStart));
		setActive(0);
	};

	const onSourceKey = (e: KeyboardEvent) => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
			e.preventDefault();
			void save();
			return;
		}
		if (choices.length === 0) return;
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

	return (
		<WikiFrame
			title={isNew ? `New page: ${baseTitle}` : `Edit ${page.title}`}
			back={{ href: pageHref(slug), label: "Page" }}
			wide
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
						value={title}
						maxLength={200}
						aria-invalid={problem !== null}
						autocomplete="off"
						onInput={(e) => setTitle(e.currentTarget.value)}
					/>
				</Field>
				{problem && <p class="error-text">{problem}</p>}

				<div class="wiki-editor-panes">
					<div class="wiki-pane wiki-source">
						<Field
							label="Source"
							hint="Markdown. Lines between --- at the top give properties. Type [[ to link a page, or : to add a directive."
						>
							<textarea
								ref={area}
								class="wiki-source-text"
								value={body}
								rows={18}
								spellcheck={true}
								aria-autocomplete="list"
								aria-controls={choices.length > 0 ? listId : undefined}
								aria-activedescendant={
									choices.length > 0 ? `${listId}-${current}` : undefined
								}
								onInput={(e) => onSource(e.currentTarget)}
								onClick={(e) =>
									setTrigger(
										findTrigger(
											e.currentTarget.value,
											e.currentTarget.selectionStart,
										),
									)
								}
								onKeyDown={(e) => onSourceKey(e)}
							/>
						</Field>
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
										{c.kind === "link"
											? `[[${c.title}]]`
											: `${":".repeat(c.colons)}${c.name}`}
									</div>
								))}
							</div>
						)}
					</div>

					<section class="wiki-pane wiki-preview" aria-labelledby={previewId}>
						<h2 id={previewId} class="wiki-pane-title">
							Preview
						</h2>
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
						<Content body={previewBody} editor />
					</section>
				</div>

				<Field
					label="Edit summary"
					hint="What changed, for the history. 300 characters at most."
				>
					<input
						type="text"
						value={comment}
						maxLength={300}
						autocomplete="off"
						onInput={(e) => setComment(e.currentTarget.value)}
					/>
				</Field>

				<div class="wiki-actions">
					<button
						type="submit"
						class="btn primary"
						disabled={saving || problem !== null}
					>
						{saveLabel}
					</button>
					<WikiLink href={pageHref(slug)} class="btn">
						Cancel
					</WikiLink>
				</div>
				<p class="muted wiki-licence">
					Your text is published under the{" "}
					<a href={LICENCE_URL} target="_blank" rel="noopener noreferrer">
						Creative Commons Attribution-ShareAlike 4.0
					</a>{" "}
					licence (CC BY-SA 4.0). Unsaved changes are kept in this browser until
					you save or discard them.
				</p>
			</form>
		</WikiFrame>
	);
}
