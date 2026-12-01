import { Empty, ErrorBox, Loading } from "@aomc-server/block-ui";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { LoadFailed, Page, usePageLoad } from "../ui/Page";
import { ArticleRoute, RevisionRoute } from "./Article";
import { useWikiHome, wikiOwner } from "./data";
import { EditorRoute } from "./Editor";
import { MAP_BACK, WikiFrame } from "./Frame";
import { HistoryRoute } from "./History";
import { subscribeWiki } from "./live";
import { parseWikiRoute, type WikiRoute } from "./route";
import { installRouter, scrollPageToTop, wikiLocation } from "./router";
import { AllPages, SpecialRoute } from "./Special";

/**
 * Everything under /wiki: the front page, pages and their editor, history, and the special pages.
 * It loads the map's data first (the viewer's role decides what can be changed).
 */
export function WikiApp() {
	const { status, retry } = usePageLoad();
	const loc = wikiLocation.value;
	useEffect(() => installRouter(), []);
	useEffect(() => subscribeWiki(), []);
	useLayoutEffect(() => {
		if (!loc.hash) scrollPageToTop();
	}, [loc.pathname]);

	if (status === "loading")
		return (
			<Page title="Wiki" back={MAP_BACK}>
				<Loading />
			</Page>
		);
	if (status === "failed")
		return (
			<Page title="Wiki" back={MAP_BACK}>
				<LoadFailed retry={retry} />
			</Page>
		);
	const route = parseWikiRoute(loc.pathname, loc.search) ?? { kind: "unknown" };
	return <WikiView route={route} />;
}

function WikiView(props: { route: WikiRoute }) {
	const { route } = props;
	switch (route.kind) {
		case "home":
			return <HomeRoute />;
		case "page":
			if (route.view === "edit")
				return <EditorRoute key={`edit:${route.slug}`} slug={route.slug} />;
			if (route.view === "history")
				return (
					<HistoryRoute
						key={`history:${route.slug}`}
						slug={route.slug}
						diff={route.diff}
					/>
				);
			if (route.oldid !== null)
				return (
					<RevisionRoute
						key={`old:${route.slug}:${route.oldid}`}
						slug={route.slug}
						oldid={route.oldid}
					/>
				);
			return <ArticleRoute key={`page:${route.slug}`} slug={route.slug} />;
		case "special":
			return (
				<SpecialRoute
					key={`special:${route.name}:${route.tag ?? ""}:${route.query}`}
					name={route.name}
					tag={route.tag}
					query={route.query}
				/>
			);
		case "unknown":
			return (
				<WikiFrame title="Not found" back={MAP_BACK}>
					<Empty>This address is not a page of the wiki.</Empty>
				</WikiFrame>
			);
	}
}

/** /wiki: the front page when one is set; otherwise the pages, with a hint for owners. */
function HomeRoute() {
	const home = useWikiHome();
	const owner = wikiOwner.value;
	if (home.data === null)
		return (
			<WikiFrame title="Wiki" back={MAP_BACK}>
				{home.error ? (
					<ErrorBox message={home.error} onRetry={home.reload} />
				) : (
					<Loading />
				)}
			</WikiFrame>
		);
	if (home.data.slug !== null)
		return (
			<ArticleRoute key={`home:${home.data.slug}`} slug={home.data.slug} home />
		);
	return (
		<WikiFrame title="Wiki" back={MAP_BACK}>
			<section class="page-section wiki-home-empty">
				<h2>No front page yet</h2>
				{owner ? (
					<p class="muted">
						Open a page and choose <strong>Set as home page</strong> to show it
						here.
					</p>
				) : (
					<p class="muted">The front page has not been set yet.</p>
				)}
			</section>
			<AllPages />
		</WikiFrame>
	);
}
