import { ErrorBox } from "@aomc-server/block-ui";
import type { WikiPage, WikiPageListItem } from "@blockmap/shared/wikiApi";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { currentMap } from "../state";
import { Page } from "../ui/Page";
import { ArticleTabs, type ArticleView } from "./ArticleTabs";
import type { Paged } from "./data";
import { wikiWritable } from "./data";
import { openNewPageDialog } from "./dialogs";
import { MarkupInline } from "./Markup";
import { isModifiedClick, navigate } from "./navigation";
import {
	pageHref,
	parseWikiRoute,
	type SpecialName,
	specialHref,
	WIKI_HOME,
} from "./route";
import { goto, scrollToHash, wikiLocation } from "./router";

export const MAP_BACK = { href: "/", label: "Map" };

/** The page a frame shows: its title is the big one, and its views are tabs under it. */
export type ArticleFrame = {
	slug: string;
	view: ArticleView;
	/** The live page, when it is loaded: the menu of its actions needs it. */
	page: WikiPage | null;
};

/**
 * The layout of every wiki page: the header (the way back to the map, the wiki's name, search,
 * and New page for editors), the sidebar (or the Menu on narrow screens), then the content with
 * its title and, for a page, its tabs. `wide` gives the editor the full width.
 */
export function WikiFrame(props: {
	title: string;
	article?: ArticleFrame;
	wide?: boolean;
	children: ComponentChildren;
}) {
	const name = currentMap.value?.map.name;
	useEffect(() => {
		document.title = name ? `${props.title} · ${name}` : props.title;
	}, [props.title, name]);
	const [menu, setMenu] = useState(false);
	const pathname = wikiLocation.value.pathname;
	useEffect(() => setMenu(false), [pathname]);
	return (
		<Page title="Wiki" wide back={MAP_BACK} actions={<HeaderActions />}>
			<div class={props.wide ? "wiki-layout wide" : "wiki-layout"}>
				<div class="wiki-sidebar">
					<WikiNav />
				</div>
				<div class="wiki-content">
					<div class="wiki-menu">
						<button
							type="button"
							class="btn small"
							aria-expanded={menu}
							aria-controls="wiki-menu-list"
							onClick={() => setMenu((open) => !open)}
						>
							Menu
						</button>
						{menu && (
							<div id="wiki-menu-list" class="wiki-menu-list">
								<WikiNav />
							</div>
						)}
					</div>
					<header class="wiki-heading">
						<h1 class="wiki-title">{props.title}</h1>
						{props.article && (
							<ArticleTabs
								slug={props.article.slug}
								view={props.article.view}
								page={props.article.page}
							/>
						)}
					</header>
					{props.children}
				</div>
			</div>
		</Page>
	);
}

/** Search and, for editors, New page: the only buttons in the header. */
function HeaderActions() {
	return (
		<>
			<SearchBox />
			{wikiWritable.value && (
				<button
					type="button"
					class="btn small primary"
					onClick={() => openNewPageDialog()}
				>
					New page
				</button>
			)}
		</>
	);
}

/** Search in the header: opens Special:Search. */
function SearchBox() {
	const [text, setText] = useState("");
	return (
		<search class="wiki-search">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					const q = text.trim();
					if (q !== "") goto(specialHref("Search", { query: q }));
				}}
			>
				<input
					type="search"
					name="q"
					value={text}
					placeholder="Search the wiki"
					aria-label="Search the wiki"
					autocomplete="off"
					spellcheck={false}
					onInput={(e) => setText(e.currentTarget.value)}
				/>
			</form>
		</search>
	);
}

const NAV: { id: SpecialName | "Home"; label: string; href: string }[] = [
	{ id: "Home", label: "Home", href: WIKI_HOME },
	{ id: "AllPages", label: "All pages", href: specialHref("AllPages") },
	{
		id: "RecentChanges",
		label: "Recent changes",
		href: specialHref("RecentChanges"),
	},
	{ id: "Tags", label: "Tags", href: specialHref("Tags") },
	{
		id: "MissingPages",
		label: "Missing pages",
		href: specialHref("MissingPages"),
	},
	{ id: "Help", label: "Help", href: specialHref("Help") },
];

/** The wiki's sections, with the one being viewed marked. */
function WikiNav() {
	const loc = wikiLocation.value;
	const route = parseWikiRoute(loc.pathname, loc.search);
	const current =
		route?.kind === "home"
			? "Home"
			: route?.kind === "special"
				? route.name
				: null;
	return (
		<nav class="wiki-nav" aria-label="Wiki">
			<ul>
				{NAV.map((item) => (
					<li key={item.id}>
						<WikiLink
							href={item.href}
							class="wiki-nav-link"
							ariaCurrent={item.id === current ? "page" : undefined}
						>
							{item.label}
						</WikiLink>
					</li>
				))}
			</ul>
		</nav>
	);
}

/** A link within the wiki, followed without a page load (other addresses load as usual). */
export function WikiLink(props: {
	href: string;
	class?: string;
	title?: string;
	ariaCurrent?: "page";
	children: ComponentChildren;
}) {
	return (
		<a
			href={props.href}
			class={props.class}
			title={props.title}
			aria-current={props.ariaCurrent}
			onClick={(e) => {
				if (e.defaultPrevented || isModifiedClick(e)) return;
				e.preventDefault();
				navigate(props.href);
			}}
		>
			{props.children}
		</a>
	);
}

/** Scrolls to the section the address names, once the page's content is there. */
export function useScrollToHash(ready: boolean) {
	const hash = wikiLocation.value.hash;
	useEffect(() => {
		if (ready && hash) scrollToHash(hash);
	}, [ready, hash]);
}

/** Pages as a list: the title of each, and its summary. */
export function PageRows(props: { pages: WikiPageListItem[] }) {
	return (
		<ul class="wiki-list">
			{props.pages.map((p) => (
				<li key={p.id}>
					<WikiLink href={pageHref(p.slug)} class="wiki-list-title">
						{p.title}
					</WikiLink>
					{p.summary !== "" && (
						<div class="wiki-list-summary">
							<MarkupInline markdown={p.summary} />
						</div>
					)}
				</li>
			))}
		</ul>
	);
}

/** The error of a paged list, and the button for the next page. */
export function PagedFooter(props: { paged: Paged<unknown>; label?: string }) {
	const { paged } = props;
	return (
		<>
			{paged.error && <ErrorBox message={paged.error} onRetry={paged.retry} />}
			{paged.hasMore && (
				<p class="wiki-more">
					<button
						type="button"
						class="btn"
						disabled={paged.busy}
						onClick={paged.more}
					>
						{props.label ?? "Show more"}
					</button>
				</p>
			)}
		</>
	);
}
