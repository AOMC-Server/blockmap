import { Empty, ErrorBox, Loading, Modal } from "@aomc-server/block-ui";
import { formatTime } from "@aomc-server/block-ui/format";
import { useAsync } from "@aomc-server/block-ui/hooks";
import { slugOf, titleOfSlug } from "@blockmap/shared/wiki";
import type { WikiPage, WikiRevision } from "@blockmap/shared/wikiApi";
import { useState } from "preact/hooks";
import { api, attempt, loginUrl, showNotice } from "../api";
import { readOnly, user } from "../state";
import { deletePage, restorePage, revertPage, setHomePage } from "./actions";
import { Content } from "./Content";
import {
	call,
	usePaged,
	useWikiHome,
	useWikiPage,
	wikiOwner,
	wikiWritable,
} from "./data";
import {
	MAP_BACK,
	PagedFooter,
	PageRows,
	useScrollToHash,
	WIKI_BACK,
	WikiFrame,
	WikiLink,
} from "./Frame";
import { pageHref, specialHref } from "./route";
import { goto } from "./router";

export const LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

/** The page of a slug, with its content, its links, and what can be done with it. */
export function ArticleRoute(props: { slug: string; home?: boolean }) {
	const { slug, home = false } = props;
	const state = useWikiPage(slug);
	const data = state.data;
	useScrollToHash(data !== null);

	if (data === null)
		return (
			<WikiFrame title={titleOfSlug(slug)} back={home ? MAP_BACK : WIKI_BACK}>
				{state.error ? (
					<ErrorBox message={state.error} onRetry={state.reload} />
				) : (
					<Loading />
				)}
			</WikiFrame>
		);
	if (!data.found) return <MissingPage slug={slug} />;

	const page = data.page;
	return (
		<WikiFrame
			title={page.title}
			back={home ? MAP_BACK : WIKI_BACK}
			actions={<PageActions page={page} />}
		>
			{page.redirectedFrom && (
				<p class="wiki-note">
					Redirected from <strong>{titleOfSlug(page.redirectedFrom)}</strong>
				</p>
			)}
			{page.deleted ? (
				<DeletedNotice page={page} />
			) : (
				<>
					<Content body={page.body} pageId={page.id} />
					<Backlinks slug={page.slug} />
					<Footer page={page} />
				</>
			)}
		</WikiFrame>
	);
}

/** A slug with no page: says so, and offers to create it. */
function MissingPage(props: { slug: string }) {
	const { slug } = props;
	const title = titleOfSlug(slugOf(slug));
	const writable = wikiWritable.value;
	return (
		<WikiFrame title={title} back={WIKI_BACK}>
			<section class="page-section wiki-missing-page">
				<p>
					There is no page called <strong>{title}</strong> yet.
				</p>
				<div class="group">
					{writable ? (
						<WikiLink href={pageHref(slug, "edit")} class="btn primary">
							Create this page
						</WikiLink>
					) : readOnly.value ? (
						<p class="muted">
							The wiki is read-only while the map is in maintenance.
						</p>
					) : user.value ? (
						<p class="muted">Only editors can create pages.</p>
					) : (
						<a class="btn primary" href={loginUrl()}>
							Log in to create it
						</a>
					)}
					<WikiLink href={specialHref("Search", { query: title })} class="btn">
						Search for “{title}”
					</WikiLink>
				</div>
			</section>
			<Backlinks slug={slug} startOpen />
		</WikiFrame>
	);
}

/** A deleted page: its history is kept; its creator or a moderator can restore it. */
export function DeletedNotice(props: {
	page: WikiPage;
	onRestored?: () => void;
}) {
	const { page } = props;
	const restore = async () => {
		if (await restorePage(page.slug)) props.onRestored?.();
	};
	return (
		<section class="page-section wiki-deleted" role="status">
			<h2>This page was deleted</h2>
			<p class="muted">
				Deleted {formatTime(page.updatedAt)} by {page.author.username}.
			</p>
			<div class="group">
				{page.canDelete && !readOnly.value && (
					<button type="button" class="btn primary" onClick={restore}>
						Restore
					</button>
				)}
				<WikiLink href={pageHref(page.slug, "history")} class="btn">
					History
				</WikiLink>
			</div>
		</section>
	);
}

/** The buttons of a page's title bar. */
function PageActions(props: { page: WikiPage }) {
	const { page } = props;
	const writable = !readOnly.value;
	const owner = wikiOwner.value;
	const [deleting, setDeleting] = useState(false);
	const home = useWikiHome(owner && !page.deleted);
	const isHome = home.data?.pageId === page.id;
	return (
		<>
			{page.canEdit && writable && !page.deleted && (
				<WikiLink href={pageHref(page.slug, "edit")} class="btn small primary">
					Edit
				</WikiLink>
			)}
			<WikiLink href={pageHref(page.slug, "history")} class="btn small">
				History
			</WikiLink>
			{page.canDelete && writable && !page.deleted && (
				<button
					type="button"
					class="btn small danger"
					onClick={() => setDeleting(true)}
				>
					Delete
				</button>
			)}
			{owner && !page.deleted && (
				<button
					type="button"
					class="btn small"
					aria-pressed={isHome}
					onClick={async () => {
						await setHomePage(isHome ? null : page.slug);
						home.reload();
					}}
				>
					{isHome ? "Remove as home page" : "Set as home page"}
				</button>
			)}
			{deleting && (
				<DeleteDialog slug={page.slug} onClose={() => setDeleting(false)} />
			)}
		</>
	);
}

function DeleteDialog(props: { slug: string; onClose: () => void }) {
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

/** The pages that link to this one, loaded when the section is opened. */
function Backlinks(props: { slug: string; startOpen?: boolean }) {
	const [open, setOpen] = useState(props.startOpen ?? false);
	return (
		<details
			class="wiki-section wiki-backlinks"
			open={props.startOpen}
			onToggle={(e) => setOpen(e.currentTarget.open)}
		>
			<summary>What links here</summary>
			{open && <BacklinkList slug={props.slug} />}
		</details>
	);
}

function BacklinkList(props: { slug: string }) {
	const { slug } = props;
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.pages[":slug"].backlinks.$get({
				param: { slug },
				query: { limit: "50", ...(cursor ? { cursor } : {}) },
			}),
		);
		return { items: body.pages, next: body.next };
	}, slug);
	return (
		<>
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && <Empty>No page links here yet.</Empty>}
			{list.items && list.items.length > 0 && <PageRows pages={list.items} />}
			<PagedFooter paged={list} />
		</>
	);
}

function Footer(props: { page: WikiPage }) {
	const { page } = props;
	return (
		<footer class="wiki-footer">
			<p>
				Last edited by <strong>{page.author.username}</strong>,{" "}
				<time dateTime={new Date(page.updatedAt).toISOString()}>
					{formatTime(page.updatedAt)}
				</time>
				{" · "}
				<WikiLink href={pageHref(page.slug, "history")}>History</WikiLink>
			</p>
			<p class="muted wiki-licence">
				Text is available under the{" "}
				<a href={LICENCE_URL} target="_blank" rel="noopener noreferrer">
					Creative Commons Attribution-ShareAlike 4.0
				</a>{" "}
				licence (CC BY-SA 4.0).
			</p>
		</footer>
	);
}

/** An old revision of a page, as it was (`?oldid=`), with what can be done with it. */
export function RevisionRoute(props: { slug: string; oldid: number }) {
	const { slug, oldid } = props;
	const page = useWikiPage(slug);
	const rev = useAsync<
		{ found: false } | { found: true; rev: WikiRevision }
	>(async () => {
		const res = await attempt(() =>
			api.api.wiki.revisions[":id"].$get({ param: { id: String(oldid) } }),
		);
		if (res.ok) return { found: true, rev: res.body };
		if (res.status === 404) return { found: false };
		throw new Error(res.error);
	}, [oldid]);
	if (page.data === null || rev.data === null) {
		const error = page.error ?? rev.error;
		return (
			<WikiFrame title={titleOfSlug(slug)} back={WIKI_BACK}>
				{error ? <ErrorBox message={error} /> : <Loading />}
			</WikiFrame>
		);
	}
	if (!rev.data.found)
		return (
			<WikiFrame title={titleOfSlug(slug)} back={WIKI_BACK}>
				<Empty>There is no such revision of this page.</Empty>
			</WikiFrame>
		);
	const r = rev.data.rev;
	const current = page.data.found ? page.data.page : null;
	const canRevert =
		current !== null &&
		wikiWritable.value &&
		!current.deleted &&
		!r.deleted &&
		r.id !== current.revisionId;
	return (
		<WikiFrame
			title={r.title}
			back={WIKI_BACK}
			actions={
				current && (
					<WikiLink href={pageHref(slug)} class="btn small">
						Current version
					</WikiLink>
				)
			}
		>
			<section class="wiki-note wiki-old-revision" role="note">
				<p>
					This is revision {r.id} of this page, saved {formatTime(r.createdAt)}{" "}
					by {r.author.username}.{r.comment && <> Summary: “{r.comment}”.</>}
				</p>
				<div class="group">
					{r.previousId !== null && (
						<WikiLink
							href={pageHref(slug, "view", { oldid: r.previousId })}
							class="btn small"
						>
							← Older
						</WikiLink>
					)}
					{r.nextId !== null && (
						<WikiLink
							href={pageHref(slug, "view", { oldid: r.nextId })}
							class="btn small"
						>
							Newer →
						</WikiLink>
					)}
					{canRevert && current && (
						<RevertButton page={current} revisionId={r.id} />
					)}
				</div>
			</section>
			{r.deleted ? (
				<Empty>This revision deleted the page.</Empty>
			) : (
				<Content body={r.body} />
			)}
		</WikiFrame>
	);
}

/** Makes an old revision the current one, after asking. */
export function RevertButton(props: {
	page: WikiPage;
	revisionId: number;
	/** The text of the button; the full name is its tooltip. */
	short?: boolean;
}) {
	const { page, revisionId, short = false } = props;
	return (
		<button
			type="button"
			class="btn small"
			title="Make this revision the current version"
			onClick={async () => {
				if (!confirm(`Make revision ${revisionId} the current version?`))
					return;
				const rev = await attempt(() =>
					api.api.wiki.revisions[":id"].$get({
						param: { id: String(revisionId) },
					}),
				);
				if (!rev.ok) {
					showNotice(rev.error, "error");
					return;
				}
				const saved = await revertPage(page, rev.body);
				if (saved) goto(pageHref(saved.slug));
			}}
		>
			{short ? "Revert" : "Revert to this revision"}
		</button>
	);
}
