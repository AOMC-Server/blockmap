import { useAsync } from "@aomc-server/block-ui/hooks";
import type { PageLinkInput, PageLinkView } from "@blockmap/shared/pageLinks";
import { parseBody, plainText } from "@blockmap/shared/wiki";
import type { WikiPageListItem } from "@blockmap/shared/wikiApi";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import {
	type PageRef,
	type PageSave,
	pageInput,
	pageRefOf,
	samePageRef,
	sectionChoices,
} from "../wiki/pageLinks";
import { fetchPage, usePageSearch } from "../wiki/pageSearch";
import { pageHref } from "../wiki/route";

const SUGGESTIONS = 8;

/** A page, and the section of it, chosen for a link: a search, then the section to link to. */
export function PagePicker(props: {
	/** Names the field for screen readers. */
	label: string;
	value: PageRef | null;
	onChange: (next: PageRef | null) => void;
	disabled?: boolean;
	error?: string | null;
}) {
	const { value, disabled = false } = props;
	const [changing, setChanging] = useState(false);
	return (
		<div class="page-picker">
			{value !== null && !changing ? (
				<div class="page-picked">
					<div class="page-picked-head">
						<a
							class="page-picked-title"
							href={pageHref(value.slug)}
							target="_blank"
							rel="noopener"
						>
							{value.title}
						</a>
						<div class="group">
							<button
								type="button"
								class="btn small"
								disabled={disabled}
								onClick={() => setChanging(true)}
							>
								Change
							</button>
							<button
								type="button"
								class="btn small"
								disabled={disabled}
								onClick={() => props.onChange(null)}
							>
								Remove
							</button>
						</div>
					</div>
					{value.deleted && (
						<p class="error-text" role="alert">
							This page was deleted. Choose another page, or remove the link.
						</p>
					)}
					<div class="page-section-pick">
						<span class="label">Section</span>
						<SectionSelect
							slug={value.slug}
							value={value.section}
							disabled={disabled}
							onChange={(section) => props.onChange({ ...value, section })}
						/>
					</div>
				</div>
			) : (
				<PageSearch
					label={props.label}
					disabled={disabled}
					onCancel={value !== null ? () => setChanging(false) : undefined}
					onPick={(page) => {
						setChanging(false);
						props.onChange({
							slug: page.slug,
							title: page.title,
							section: null,
						});
					}}
				/>
			)}
			{props.error && (
				<p class="error-text" role="alert">
					{props.error}
				</p>
			)}
		</div>
	);
}

/** The sections of a page, as the section a link names. "Whole page" is no section. */
function SectionSelect(props: {
	slug: string;
	value: string | null;
	disabled: boolean;
	onChange: (section: string | null) => void;
}) {
	const state = useAsync(
		(signal) =>
			fetchPage(props.slug, signal).then(
				(page) => parseBody(page.body).sections,
			),
		[props.slug],
	);
	const sections = state.data;
	return (
		<select
			aria-label="Section"
			value={props.value ?? ""}
			disabled={props.disabled || sections === null}
			onChange={(e) => props.onChange(e.currentTarget.value || null)}
		>
			{sections === null ? (
				<option value="">{state.error ? "Unavailable" : "Loading…"}</option>
			) : (
				<>
					<option value="">Whole page</option>
					{sectionChoices(sections, props.value).map((c) => (
						<option key={c.anchor} value={c.anchor}>
							{c.label}
						</option>
					))}
				</>
			)}
		</select>
	);
}

/** A text field that searches the pages as you type. */
function PageSearch(props: {
	label: string;
	disabled: boolean;
	onPick: (page: WikiPageListItem) => void;
	onCancel?: () => void;
}) {
	const [text, setText] = useState("");
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const listId = useId();
	const search = usePageSearch(open ? text : "", SUGGESTIONS);
	const found = search.items ?? [];

	useEffect(() => setActive(0), [search.items]);

	useEffect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (!root.current?.contains(e.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onDown);
		return () => document.removeEventListener("pointerdown", onDown);
	}, [open]);

	const choose = (page: WikiPageListItem | undefined) => {
		if (!page) return;
		setOpen(false);
		setText("");
		props.onPick(page);
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			if (open) {
				e.preventDefault();
				e.stopPropagation();
				setOpen(false);
			} else if (props.onCancel) {
				e.preventDefault();
				e.stopPropagation();
				props.onCancel();
			}
		} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			if (!open) {
				setOpen(true);
				return;
			}
			if (found.length === 0) return;
			const step = e.key === "ArrowDown" ? 1 : -1;
			setActive((active + step + found.length) % found.length);
		} else if (e.key === "Enter" && open) {
			e.preventDefault();
			choose(found[active]);
		}
	};

	return (
		<div class="page-search" ref={root}>
			<input
				type="text"
				role="combobox"
				aria-label={props.label}
				aria-expanded={open}
				aria-controls={listId}
				aria-autocomplete="list"
				aria-activedescendant={
					open && found.length > 0 ? `${listId}-${active}` : undefined
				}
				autocomplete="off"
				spellcheck={false}
				value={text}
				maxLength={200}
				disabled={props.disabled}
				placeholder="Search pages"
				onFocus={() => setOpen(true)}
				onInput={(e) => {
					setText(e.currentTarget.value);
					setOpen(true);
				}}
				onKeyDown={onKeyDown}
			/>
			{open && text.trim() !== "" && (
				<div class="page-options" role="listbox" id={listId}>
					{found.map((p, i) => (
						<div
							key={p.id}
							id={`${listId}-${i}`}
							role="option"
							tabIndex={-1}
							aria-selected={i === active}
							class={`page-option ${i === active ? "active" : ""}`}
							onPointerDown={(e) => e.preventDefault()}
							onMouseEnter={() => setActive(i)}
							onClick={() => choose(p)}
							onKeyDown={(e) => {
								if (e.key === "Enter") choose(p);
							}}
						>
							<span class="page-option-title">{p.title}</span>
							{p.summary !== "" && (
								<span class="page-option-summary">{plainText(p.summary)}</span>
							)}
						</div>
					))}
					{search.error && (
						<div class="page-option-note error-text">{search.error}</div>
					)}
					{!search.error && search.pending && found.length === 0 && (
						<div class="page-option-note muted">Searching…</div>
					)}
					{!search.error && !search.pending && found.length === 0 && (
						<div class="page-option-note muted">No pages found.</div>
					)}
				</div>
			)}
		</div>
	);
}

export type CreateOutcome =
	| { ok: true; page: PageRef }
	| { ok: false; error: string };

/**
 * The page link of one thing (a layer, a player): the picker, and Save, which sends the choice
 * (or removes the link). `create` offers to make a page for a link that has none yet.
 */
export function PageLinkForm(props: {
	label: string;
	link: PageLinkView | null;
	disabled?: boolean;
	save: (page: PageLinkInput | null) => Promise<PageSave>;
	onSaved?: () => void;
	create?: { label: string; run: () => Promise<CreateOutcome> };
}) {
	const { link, disabled = false } = props;
	const initial = pageRefOf(link, link?.section ?? null);
	const [draft, setDraft] = useState<PageRef | null>(initial);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const dirty = !samePageRef(draft, initial);

	const store = async (ref: PageRef | null) => {
		setBusy(true);
		setError(null);
		try {
			const out = await props.save(pageInput(ref));
			if (out.saved) props.onSaved?.();
			else if (out.pageIssue) setError(out.pageIssue);
			return out.saved;
		} finally {
			setBusy(false);
		}
	};

	const create = props.create;
	const makePage = async () => {
		if (!create) return;
		setBusy(true);
		setError(null);
		const made = await create.run();
		setBusy(false);
		if (!made.ok) {
			setError(made.error);
			return;
		}
		setDraft(made.page);
		await store(made.page);
	};

	return (
		<div class="page-link-form">
			<PagePicker
				label={props.label}
				value={draft}
				disabled={disabled || busy}
				onChange={(next) => {
					setDraft(next);
					setError(null);
				}}
			/>
			<div class="group">
				<button
					type="button"
					class="btn primary small"
					disabled={disabled || busy || !dirty}
					onClick={() => void store(draft)}
				>
					{busy ? "Saving…" : "Save"}
				</button>
				{create && draft === null && (
					<button
						type="button"
						class="btn small"
						disabled={disabled || busy}
						onClick={() => void makePage()}
					>
						{create.label}
					</button>
				)}
			</div>
			{error && (
				<p class="error-text" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}
