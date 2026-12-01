import {
	Badge,
	Count,
	Empty,
	ErrorBox,
	Loading,
	Tabs,
} from "@aomc-server/block-ui";
import { formatInt, formatTime } from "@aomc-server/block-ui/format";
import { useAsync } from "@aomc-server/block-ui/hooks";
import { titleOfSlug } from "@blockmap/shared/wiki";
import type { WikiChange } from "@blockmap/shared/wikiApi";
import { api } from "../api";
import { call, usePaged } from "./data";
import { PagedFooter, PageRows, WIKI_BACK, WikiFrame, WikiLink } from "./Frame";
import { pageHref, type SpecialName, specialHref, tagFilter } from "./route";
import { goto } from "./router";

const TABS: { id: SpecialName; label: string }[] = [
	{ id: "AllPages", label: "All pages" },
	{ id: "RecentChanges", label: "Recent changes" },
	{ id: "MissingPages", label: "Missing pages" },
	{ id: "Tags", label: "Tags" },
];

const TITLES: Record<SpecialName, string> = {
	AllPages: "All pages",
	RecentChanges: "Recent changes",
	MissingPages: "Missing pages",
	Tags: "Tags",
	Search: "Search",
};

/** A special page (`/wiki/Special:<name>`): generated lists of the wiki. */
export function SpecialRoute(props: {
	name: SpecialName;
	tag: string | null;
	query: string;
}) {
	const { name, tag, query } = props;
	if (name === "Search")
		return (
			<WikiFrame title={query ? `Search: ${query}` : "Search"} back={WIKI_BACK}>
				{query === "" ? (
					<Empty>Type what you are looking for in the search box above.</Empty>
				) : (
					<SearchResults query={query} />
				)}
			</WikiFrame>
		);
	const title = name === "Tags" && tag ? `Tag: ${tag}` : TITLES[name];
	return (
		<WikiFrame title={title} back={WIKI_BACK}>
			<Tabs
				label="Special pages"
				tabs={TABS.map((t) => ({
					id: t.id,
					label: t.label,
					href: specialHref(t.id),
				}))}
				value={name}
				onChange={(id) => goto(specialHref(id))}
			/>
			{name === "AllPages" && <AllPages />}
			{name === "RecentChanges" && <RecentChanges />}
			{name === "MissingPages" && <MissingPages />}
			{name === "Tags" && (tag ? <TagPages tag={tag} /> : <TagList />)}
		</WikiFrame>
	);
}

/** Every live page, by slug. Also the front page's index when none is set. */
export function AllPages() {
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.pages.$get({
				query: { limit: "50", ...(cursor ? { cursor } : {}) },
			}),
		);
		return { items: body.pages, next: body.next };
	}, "all");
	return (
		<section class="page-section">
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && <Empty>No pages yet.</Empty>}
			{list.items && list.items.length > 0 && <PageRows pages={list.items} />}
			<PagedFooter paged={list} />
		</section>
	);
}

function RecentChanges() {
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.recent.$get({
				query: { limit: "50", ...(cursor ? { before: cursor } : {}) },
			}),
		);
		return {
			items: body.changes,
			next: body.nextBefore === null ? null : String(body.nextBefore),
		};
	}, "recent");
	return (
		<section class="page-section">
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && <Empty>Nothing has changed yet.</Empty>}
			{list.items && list.items.length > 0 && (
				<ul class="wiki-list wiki-changes">
					{list.items.map((c) => (
						<ChangeRow key={c.id} change={c} />
					))}
				</ul>
			)}
			<PagedFooter paged={list} />
		</section>
	);
}

function ChangeRow(props: { change: WikiChange }) {
	const { change: c } = props;
	const delta = c.sizeDelta;
	return (
		<li>
			<WikiLink href={pageHref(c.currentSlug)} class="wiki-list-title">
				{c.title}
			</WikiLink>
			{c.created && (
				<>
					{" "}
					<Badge>new page</Badge>
				</>
			)}
			{c.deleted && (
				<>
					{" "}
					<Badge kind="error">deleted</Badge>
				</>
			)}
			<div class="wiki-list-summary">
				<WikiLink href={pageHref(c.currentSlug, "view", { oldid: c.id })}>
					{formatTime(c.createdAt)}
				</WikiLink>{" "}
				· {c.author.username}
				{c.comment && <> · {c.comment}</>} ·{" "}
				<span
					class={`wiki-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}
				>
					{delta > 0 ? `+${formatInt(delta)}` : formatInt(delta)}
				</span>{" "}
				<WikiLink href={pageHref(c.currentSlug, "history")}>History</WikiLink>
			</div>
		</li>
	);
}

function MissingPages() {
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.missing.$get({
				query: { limit: "50", ...(cursor ? { cursor } : {}) },
			}),
		);
		return { items: body.missing, next: body.next };
	}, "missing");
	return (
		<section class="page-section">
			<p class="muted">
				Pages that are linked to but don't exist yet, most linked first.
			</p>
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && (
				<Empty>No links lead to missing pages.</Empty>
			)}
			{list.items && list.items.length > 0 && (
				<ul class="wiki-list">
					{list.items.map((m) => (
						<li key={m.slug}>
							<WikiLink href={pageHref(m.slug)} class="wiki-list-title">
								{titleOfSlug(m.slug)}
							</WikiLink>{" "}
							<span class="muted">
								linked from {m.count} {m.count === 1 ? "page" : "pages"}
							</span>
						</li>
					))}
				</ul>
			)}
			<PagedFooter paged={list} />
		</section>
	);
}

function TagList() {
	const state = useAsync(async () => {
		const body = await call(() => api.api.wiki.tags.$get());
		return body.tags;
	}, []);
	if (state.data === null)
		return state.error ? (
			<ErrorBox message={state.error} onRetry={state.reload} />
		) : (
			<Loading />
		);
	if (state.data.length === 0) return <Empty>No page has a tag yet.</Empty>;
	return (
		<section class="page-section">
			<p class="muted">
				Tags are the words of a page's <code>tags</code> property.
			</p>
			<ul class="wiki-tags">
				{state.data.map((t) => (
					<li key={t.tag}>
						<WikiLink
							href={specialHref("Tags", { tag: t.tag })}
							class="wiki-tag"
						>
							{t.tag} <Count>{t.count}</Count>
						</WikiLink>
					</li>
				))}
			</ul>
		</section>
	);
}

function TagPages(props: { tag: string }) {
	const { tag } = props;
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.pages.$get({
				query: {
					filter: tagFilter(tag),
					limit: "50",
					...(cursor ? { cursor } : {}),
				},
			}),
		);
		return { items: body.pages, next: body.next };
	}, tag);
	return (
		<section class="page-section">
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && <Empty>No page has this tag.</Empty>}
			{list.items && list.items.length > 0 && <PageRows pages={list.items} />}
			<PagedFooter paged={list} />
		</section>
	);
}

function SearchResults(props: { query: string }) {
	const { query } = props;
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.pages.$get({
				query: {
					q: query,
					limit: "25",
					...(cursor ? { cursor } : {}),
				},
			}),
		);
		return { items: body.pages, next: body.next };
	}, query);
	return (
		<section class="page-section" aria-label="Results">
			{list.items === null && !list.error && <Loading />}
			{list.items?.length === 0 && <Empty>No page matches “{query}”.</Empty>}
			{list.items && list.items.length > 0 && <PageRows pages={list.items} />}
			<PagedFooter paged={list} />
		</section>
	);
}
