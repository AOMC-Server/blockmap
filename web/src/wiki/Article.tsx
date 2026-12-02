import { Empty, ErrorBox, Loading } from "@aomc-server/block-ui";
import { formatTime } from "@aomc-server/block-ui/format";
import { useAsync } from "@aomc-server/block-ui/hooks";
import {
	isPlayerTitle,
	propertyValues,
	slugOf,
	titleOfSlug,
} from "@blockmap/shared/wiki";
import type { WikiPage, WikiRevision } from "@blockmap/shared/wikiApi";
import { useEffect, useState } from "preact/hooks";
import { api, attempt, loginUrl, showNotice } from "../api";
import { readOnly, user } from "../state";
import { AppLink } from "./AppLink";
import { restorePage, revertPage } from "./actions";
import { Content } from "./Content";
import { call, usePaged, useWikiPage, wikiWritable } from "./data";
import {
	PagedFooter,
	PageRows,
	useScrollToHash,
	WikiFrame,
	WikiLink,
} from "./Frame";
import { type OnMap, useOnMap } from "./linked";
import { onMapSummary } from "./onMap";
import { PlayerCard, type PlayerData, PlayerSections } from "./PlayerArticle";
import { revisionNumbers, useRevisions } from "./revisionList";
import { pageHref, playerHref, specialHref } from "./route";
import { goto } from "./router";

export const LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

/** The page of a slug: its text, what is on the map, and what can be done with it. */
export function ArticleRoute(props: {
	slug: string;
	/** The player whose page this is: their card leads the infobox, their builds follow the text. */
	player?: PlayerData;
}) {
	const { slug, player } = props;
	const state = useWikiPage(slug);
	const data = state.data;
	const onMap = useOnMap(
		slug,
		data?.found === true && !data.page.deleted,
		true,
	);
	useScrollToHash(data !== null);

	// An old title can lead to a player's page: show it as the player's page, with their card.
	const toPlayer =
		!player &&
		data?.found === true &&
		!data.page.deleted &&
		isPlayerTitle(data.page.slug)
			? data.page.slug
			: null;
	useEffect(() => {
		if (toPlayer) goto(pageHref(toPlayer), true);
	}, [toPlayer]);

	// A player's page is titled with their name as it is written: the address of an older page
	// starts with a capital whatever the name does.
	if (data === null)
		return (
			<WikiFrame title={player ? player.player.name : titleOfSlug(slug)}>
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
			title={player ? player.player.name : page.title}
			article={{
				slug: page.slug,
				view: "read",
				page,
				bar: page.deleted ? null : <OnMapLine onMap={onMap} />,
			}}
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
					<Content
						body={page.body}
						page={page}
						onMap={onMap}
						infoboxLead={
							player && (
								<PlayerCard
									data={player}
									pageSlug={page.slug}
									onChange={state.reload}
								/>
							)
						}
						empty={
							<EmptyText
								who={player?.player.name ?? null}
								editHref={
									player
										? playerHref(player.player, "edit")
										: pageHref(page.slug, "edit")
								}
							/>
						}
						after={player && <PlayerSections data={player} />}
					/>
					<Footer page={page} />
				</>
			)}
		</WikiFrame>
	);
}

/** The left of the bar under the title: how many things on the map show the page, and the way there. */
function OnMapLine(props: { onMap: OnMap }) {
	const { onMap } = props;
	const linked = onMap.linked.data;
	const summary = linked
		? onMapSummary({
				features: linked.features.length,
				layers: linked.layers.length,
				// Players are not on the map: a page about one is their page.
				players: 0,
			})
		: null;
	if (summary === null) return null;
	return (
		<AppLink
			href={onMap.mapHref}
			class="wiki-onmap"
			title="Open the map with this page beside it"
		>
			<span class="wiki-onmap-icon" aria-hidden="true" />
			Show on the map
			<span class="wiki-onmap-count">{summary}</span>
		</AppLink>
	);
}

/** What a page without text says: nothing is written yet, and for editors the way to write it. */
export function EmptyText(props: { who: string | null; editHref: string }) {
	return (
		<>
			<p class="muted">
				{props.who
					? `Nobody has written about ${props.who} yet.`
					: "This page has no text yet."}
			</p>
			{wikiWritable.value && (
				<p>
					<WikiLink href={props.editHref} class="btn primary">
						{props.who ? `Write about ${props.who}` : "Write it"}
					</WikiLink>
				</p>
			)}
		</>
	);
}

/** The page's tags, at its foot. */
function Tags(props: { page: WikiPage }) {
	const tags = propertyValues(props.page.properties.tags ?? "");
	if (tags.length === 0) return null;
	return (
		<div class="wiki-tagbox">
			<span class="wiki-tagbox-label">Tags</span>
			<ul class="wiki-tags">
				{tags.map((tag) => (
					<li key={tag}>
						<WikiLink href={specialHref("Tags", { tag })} class="wiki-tag">
							{tag}
						</WikiLink>
					</li>
				))}
			</ul>
		</div>
	);
}

/** A slug with no page: says so, and offers to create it. */
function MissingPage(props: { slug: string }) {
	const { slug } = props;
	const title = titleOfSlug(slugOf(slug));
	const writable = wikiWritable.value;
	return (
		<WikiFrame title={title}>
			<section class="page-section wiki-missing">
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
			<footer class="wiki-footer">
				<Backlinks slug={slug} startOpen />
			</footer>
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
		<section class="wiki-note wiki-deleted" role="status">
			<div>
				<p>This page was deleted.</p>
				<p class="muted">
					Deleted {formatTime(page.updatedAt)} by {page.author.username}.
				</p>
			</div>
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

/** Below the text: who edited it last, what links here (collapsed), and the licence. */
function Footer(props: { page: WikiPage }) {
	const { page } = props;
	return (
		<footer class="wiki-footer">
			<Tags page={page} />
			<p>
				Last edited by <strong>{page.author.username}</strong>,{" "}
				<time dateTime={new Date(page.updatedAt).toISOString()}>
					{formatTime(page.updatedAt)}
				</time>
				{" · "}
				<WikiLink href={pageHref(page.slug, "history")}>History</WikiLink>
			</p>
			<Backlinks slug={page.slug} />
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

/** The pages that link to this one, loaded when the section is opened. */
function Backlinks(props: { slug: string; startOpen?: boolean }) {
	const [open, setOpen] = useState(props.startOpen ?? false);
	return (
		<details
			id="wiki-backlinks"
			class="wiki-backlinks"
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

/** An old revision of a page, as it was (`?oldid=`), with what can be done with it. */
export function RevisionRoute(props: { slug: string; oldid: number }) {
	const { slug, oldid } = props;
	const page = useWikiPage(slug);
	const history = useRevisions(slug);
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
			<WikiFrame title={titleOfSlug(slug)}>
				{error ? <ErrorBox message={error} /> : <Loading />}
			</WikiFrame>
		);
	}
	if (!rev.data.found)
		return (
			<WikiFrame title={titleOfSlug(slug)}>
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
	const number = revisionNumbers(history.data ?? []).get(r.id);
	return (
		<WikiFrame title={r.title} article={{ slug, view: "read", page: current }}>
			<section class="wiki-note wiki-old-revision" role="note">
				<p>
					This is {number ? `revision ${number}` : "an older revision"} of this
					page, saved {formatTime(r.createdAt)} by {r.author.username}.
					{r.comment && <> Summary: “{r.comment}”.</>}
				</p>
				<div class="group">
					{current && (
						<WikiLink href={pageHref(slug)} class="btn small">
							Current version
						</WikiLink>
					)}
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
