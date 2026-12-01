import { parseBody, type Section } from "@blockmap/shared/wiki";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { api, attempt, showNotice } from "../api";
import { copyText } from "../clipboard";
import { wikiWritable } from "./data";
import { openLinkDialog, openNewPageDialog } from "./dialogs";
import type { ArticleFrame } from "./Frame";
import { WikiLink } from "./Frame";
import { isModifiedClick } from "./navigation";
import {
	pageHref,
	parseWikiRoute,
	type SpecialName,
	specialHref,
	WIKI_HOME,
} from "./route";
import { goto, scrollToHash, wikiLocation } from "./router";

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
		label: "Wanted pages",
		href: specialHref("MissingPages"),
	},
];

const HELP: { label: string; hash: string }[] = [
	{ label: "How the wiki works", hash: "basics" },
	{ label: "Formatting", hash: "formatting" },
	{ label: "Blocks", hash: "blocks" },
	{ label: "Map filters", hash: "filters" },
];

/**
 * The wiki's sidebar (and, on narrow screens, the Menu): the wiki's own pages, the contents of the
 * page being read with the section in view marked, the tools for that page, and help.
 */
export function WikiSidebar(props: { article?: ArticleFrame; menu?: boolean }) {
	const { article } = props;
	const loc = wikiLocation.value;
	const route = parseWikiRoute(loc.pathname, loc.search);
	const current =
		route?.kind === "home"
			? "Home"
			: route?.kind === "special"
				? route.name
				: null;
	const page = article?.page ?? null;
	const live = page !== null && !page.deleted;
	const reading = article?.view === "read" && live;
	const body = reading ? page.body : "";
	const sections = useMemo(
		() => (body ? parseBody(body).sections : []),
		[body],
	);
	const writable = wikiWritable.value;

	return (
		<nav class={props.menu ? "wiki-side menu" : "wiki-side"} aria-label="Wiki">
			<Group title="Wiki">
				{NAV.map((item) => (
					<li key={item.id}>
						<WikiLink
							href={item.href}
							class="wiki-side-link"
							ariaCurrent={item.id === current ? "page" : undefined}
						>
							{item.label}
						</WikiLink>
					</li>
				))}
				<li>
					<button
						type="button"
						class="plain wiki-side-link"
						onClick={() => void randomPage()}
					>
						Random page
					</button>
				</li>
			</Group>
			{sections.length > 0 && !props.menu && (
				<Group title="Contents">
					<SideContents sections={sections} />
				</Group>
			)}
			{live && article && (
				<Group title="This page">
					<li>
						<button
							type="button"
							class="plain wiki-side-link"
							onClick={() => showBacklinks(article.slug)}
						>
							What links here
						</button>
					</li>
					{writable && (
						<li>
							<button
								type="button"
								class="plain wiki-side-link"
								onClick={() => openLinkDialog(page)}
							>
								Link to the map…
							</button>
						</li>
					)}
					<li>
						<button
							type="button"
							class="plain wiki-side-link"
							onClick={() =>
								void copyText(
									new URL(pageHref(page.slug), location.origin).href,
									"Link copied",
								)
							}
						>
							Copy link
						</button>
					</li>
				</Group>
			)}
			<Group title="Help">
				{writable && (
					<li>
						<button
							type="button"
							class="plain wiki-side-link"
							onClick={() => openNewPageDialog()}
						>
							Create a page
						</button>
					</li>
				)}
				{HELP.map((item) => (
					<li key={item.hash}>
						<WikiLink
							href={`${specialHref("Help")}#${item.hash}`}
							class="wiki-side-link"
							ariaCurrent={
								current === "Help" && loc.hash === `#${item.hash}`
									? "page"
									: undefined
							}
						>
							{item.label}
						</WikiLink>
					</li>
				))}
			</Group>
		</nav>
	);
}

function Group(props: { title: string; children: ComponentChildren }) {
	return (
		<section class="wiki-side-group">
			<h2 class="wiki-side-title">{props.title}</h2>
			<ul>{props.children}</ul>
		</section>
	);
}

/** The page's headings, with the one being read marked. */
function SideContents(props: { sections: Section[] }) {
	const { sections } = props;
	const active = useActiveSection(sections);
	return (
		<>
			<li>
				<button
					type="button"
					class="plain wiki-side-link wiki-side-top"
					onClick={() => {
						const { pathname, search } = wikiLocation.value;
						goto(`${pathname}${search}`, true);
						scroller()?.scrollTo({ top: 0, behavior: "smooth" });
					}}
				>
					(Top)
				</button>
			</li>
			{sections.map((s, i) => (
				<li key={`${s.anchor}-${i}`}>
					<a
						href={`#${encodeURIComponent(s.anchor)}`}
						class={`wiki-side-link wiki-side-depth-${Math.min(s.depth, 4)}`}
						aria-current={s.anchor === active ? "location" : undefined}
						onClick={(e) => {
							if (isModifiedClick(e)) return;
							e.preventDefault();
							const { pathname, search } = wikiLocation.value;
							const hash = `#${encodeURIComponent(s.anchor)}`;
							goto(`${pathname}${search}${hash}`, true);
							scrollToHash(hash);
						}}
					>
						{s.title}
					</a>
				</li>
			))}
		</>
	);
}

/** The scrolling area of the standalone pages. */
const scroller = () =>
	document.querySelector<HTMLElement>(".page-root > main.page");

/** The heading the reader is at: the last one above the top quarter of the screen. */
function useActiveSection(sections: Section[]): string | null {
	const [active, setActive] = useState<string | null>(null);
	useEffect(() => {
		const area = scroller();
		if (!area) return;
		let frame = 0;
		const update = () => {
			frame = 0;
			const line = area.getBoundingClientRect().top + area.clientHeight / 4;
			let found: string | null = null;
			for (const s of sections) {
				const el = document.getElementById(s.anchor);
				if (el && el.getBoundingClientRect().top <= line) found = s.anchor;
			}
			setActive(found);
		};
		const onScroll = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		area.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			area.removeEventListener("scroll", onScroll);
			if (frame) cancelAnimationFrame(frame);
		};
	}, [sections]);
	return active;
}

/** Opens "What links here" at the foot of the page, and scrolls to it. */
function showBacklinks(slug: string) {
	const el = document.getElementById("wiki-backlinks");
	if (el instanceof HTMLDetailsElement) {
		el.open = true;
		el.scrollIntoView({ behavior: "smooth", block: "start" });
		return;
	}
	goto(pageHref(slug));
}

/** Goes to a page picked at random. */
async function randomPage() {
	const res = await attempt(() =>
		api.api.wiki.pages.$get({ query: { limit: "200" } }),
	);
	if (!res.ok) {
		showNotice(res.error, "error");
		return;
	}
	const pages = res.body.pages;
	const here = wikiLocation.value.pathname;
	const others = pages.filter((p) => pageHref(p.slug) !== here);
	const pick = others[Math.floor(Math.random() * others.length)];
	if (pick) goto(pageHref(pick.slug));
}
