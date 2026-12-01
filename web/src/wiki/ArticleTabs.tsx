import { Modal } from "@aomc-server/block-ui";
import type { WikiPage } from "@blockmap/shared/wikiApi";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { deletePage, setHomePage } from "./actions";
import { useWikiHome, wikiOwner, wikiWritable } from "./data";
import { openLinkDialog } from "./dialogs";
import { WikiLink } from "./Frame";
import { pageHref } from "./route";

export type ArticleView = "read" | "edit" | "history";

/**
 * The bar under a page's title: on its left what the page has on the map (`start`), on its right
 * the views of the page (Read, Edit, History) as tabs standing on the bar's line, and More with the
 * rarer actions. Viewers see Read and History only.
 */
export function ArticleTabs(props: {
	slug: string;
	view: ArticleView;
	page: WikiPage | null;
	start?: ComponentChildren;
}) {
	const { slug, view, page } = props;
	const writable = wikiWritable.value;
	const tabs: { id: ArticleView; label: string; href: string }[] = [
		{ id: "read", label: "Read", href: pageHref(slug) },
		...(writable && !page?.deleted
			? [{ id: "edit" as const, label: "Edit", href: pageHref(slug, "edit") }]
			: []),
		{ id: "history", label: "History", href: pageHref(slug, "history") },
	];
	return (
		<div class="wiki-viewbar">
			<div class="wiki-viewbar-start">{props.start}</div>
			<nav class="wiki-views" aria-label="Page">
				{tabs.map((tab) => (
					<WikiLink
						key={tab.id}
						href={tab.href}
						class="wiki-view"
						ariaCurrent={tab.id === view ? "page" : undefined}
					>
						{tab.label}
					</WikiLink>
				))}
				{page !== null && <PageMenu page={page} />}
			</nav>
		</div>
	);
}

/**
 * The More menu: link the page to the map, set or remove the front page, delete the page. Only the
 * items the viewer may use are listed; with none, there is no menu.
 */
function PageMenu(props: { page: WikiPage }) {
	const { page } = props;
	const ref = useRef<HTMLDetailsElement>(null);
	const [deleting, setDeleting] = useState(false);
	const owner = wikiOwner.value;
	const writable = wikiWritable.value;
	const live = !page.deleted;
	const home = useWikiHome(owner && live);
	const isHome = home.data?.pageId === page.id;

	useEffect(() => {
		const onDown = (e: PointerEvent) => {
			const el = ref.current;
			if (el?.open && !el.contains(e.target as Node)) el.open = false;
		};
		document.addEventListener("pointerdown", onDown);
		return () => document.removeEventListener("pointerdown", onDown);
	}, []);

	const close = () => {
		if (ref.current) ref.current.open = false;
	};
	const canLink = writable && live;
	const canHome = owner && live;
	const canDelete = page.canDelete && writable && live;
	if (!canLink && !canHome && !canDelete) return null;

	return (
		<>
			<details class="row-menu wiki-page-menu" ref={ref}>
				<summary class="wiki-view" title="More actions">
					More <span aria-hidden="true">▾</span>
				</summary>
				<div class="row-menu-list">
					{canLink && (
						<button
							type="button"
							class="plain"
							onClick={() => {
								close();
								openLinkDialog(page);
							}}
						>
							Link to the map…
						</button>
					)}
					{canHome && (
						<button
							type="button"
							class="plain"
							aria-pressed={isHome}
							onClick={async () => {
								close();
								await setHomePage(isHome ? null : page.slug);
								home.reload();
							}}
						>
							{isHome ? "Remove as home page" : "Set as home page"}
						</button>
					)}
					{canDelete && (
						<button
							type="button"
							class="plain wiki-menu-danger"
							onClick={() => {
								close();
								setDeleting(true);
							}}
						>
							Delete page…
						</button>
					)}
				</div>
			</details>
			{deleting && (
				<DeleteDialog slug={page.slug} onClose={() => setDeleting(false)} />
			)}
		</>
	);
}

/** Asks for the reason, then deletes the page (its history stays; its creator or a moderator can restore it). */
export function DeleteDialog(props: { slug: string; onClose: () => void }) {
	const [comment, setComment] = useState("");
	const [busy, setBusy] = useState(false);
	const submit = async () => {
		setBusy(true);
		const ok = await deletePage(props.slug, comment.trim());
		setBusy(false);
		if (ok) props.onClose();
	};
	return (
		<Modal title="Delete page" onClose={props.onClose}>
			<p>
				The page is hidden, and its title is free for another page. Its history
				is kept, and its creator or a moderator can restore it.
			</p>
			<div class="field">
				<label class="field-control">
					<span class="label">Reason (optional)</span>
					<input
						type="text"
						value={comment}
						maxLength={300}
						onInput={(e) => setComment(e.currentTarget.value)}
					/>
				</label>
			</div>
			<div class="modal-actions">
				<button
					type="button"
					class="btn danger"
					disabled={busy}
					onClick={submit}
				>
					Delete page
				</button>
				<span class="spacer" />
				<button type="button" class="btn" onClick={props.onClose}>
					Cancel
				</button>
			</div>
		</Modal>
	);
}
