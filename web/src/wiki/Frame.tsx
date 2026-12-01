import { type BackLink, ErrorBox } from "@aomc-server/block-ui";
import type { WikiPageListItem } from "@blockmap/shared/wikiApi";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { currentMap } from "../state";
import { Page } from "../ui/Page";
import type { Paged } from "./data";
import { MarkupInline } from "./Markup";
import { isModifiedClick, navigate } from "./navigation";
import { pageHref, specialHref, WIKI_HOME } from "./route";
import { goto, scrollToHash, wikiLocation } from "./router";

export const WIKI_BACK: BackLink = { href: WIKI_HOME, label: "Wiki" };
export const MAP_BACK: BackLink = { href: "/", label: "Map" };

/** The layout of every wiki page: the title bar (search, then the page's own actions), and the content. */
export function WikiFrame(props: {
	title: string;
	wide?: boolean;
	back?: BackLink;
	actions?: ComponentChildren;
	children: ComponentChildren;
}) {
	const name = currentMap.value?.map.name;
	useEffect(() => {
		document.title = name ? `${props.title} · ${name}` : props.title;
	}, [props.title, name]);
	return (
		<Page
			title={props.title}
			wide={props.wide}
			back={props.back ?? WIKI_BACK}
			actions={
				<>
					<SearchBox />
					{props.actions}
				</>
			}
		>
			{props.children}
		</Page>
	);
}

/** Search in the title bar: opens Special:Search. */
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

/** A link within the wiki, followed without a page load (other addresses load as usual). */
export function WikiLink(props: {
	href: string;
	class?: string;
	title?: string;
	children: ComponentChildren;
}) {
	return (
		<a
			href={props.href}
			class={props.class}
			title={props.title}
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
