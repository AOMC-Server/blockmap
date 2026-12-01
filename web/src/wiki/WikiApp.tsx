import { Empty, ErrorBox, Loading } from "@aomc-server/block-ui";
import { isPlayerTitle, PLAYER_PREFIX } from "@blockmap/shared/wiki";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { LoadFailed, usePageLoad } from "../ui/Page";
import { ArticleRoute, RevisionRoute } from "./Article";
import { useWikiHome, wikiOwner } from "./data";
import { EditorRoute } from "./Editor";
import { WikiFrame } from "./Frame";
import { HistoryRoute } from "./History";
import { subscribeWiki } from "./live";
import { WikiDialogs } from "./PageDialogs";
import { PlayerPageRoute, PlayerRoute } from "./PlayerArticle";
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
			<WikiFrame title="Wiki">
				<Loading />
			</WikiFrame>
		);
	if (status === "failed")
		return (
			<WikiFrame title="Wiki">
				<LoadFailed retry={retry} />
			</WikiFrame>
		);
	const route = parseWikiRoute(loc.pathname, loc.search) ?? { kind: "unknown" };
	return (
		<>
			<WikiView route={route} />
			<WikiDialogs />
		</>
	);
}

function WikiView(props: { route: WikiRoute }) {
	const { route } = props;
	switch (route.kind) {
		case "home":
			return <HomeRoute />;
		case "page":
			if (isPlayerTitle(route.slug) && route.oldid === null)
				return (
					<PlayerPageRoute
						key={`player:${route.slug}:${route.uuid ?? ""}:${route.view}`}
						// Minecraft names have underscores, never spaces: the slug is the name.
						name={route.slug.slice(PLAYER_PREFIX.length).replaceAll(" ", "_")}
						uuid={route.uuid}
						view={route.view}
						diff={route.diff}
					/>
				);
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
		case "player":
			return <PlayerRoute key={`player:${route.key}`} playerKey={route.key} />;
		case "unknown":
			return (
				<WikiFrame title="Not found">
					<Empty>This address is not a page of the wiki.</Empty>
				</WikiFrame>
			);
	}
}

/** /wiki: the front page when one is set, laid out as any page; otherwise the list of pages, with a hint for owners. */
function HomeRoute() {
	const home = useWikiHome();
	const owner = wikiOwner.value;
	if (home.data === null)
		return (
			<WikiFrame title="Wiki">
				{home.error ? (
					<ErrorBox message={home.error} onRetry={home.reload} />
				) : (
					<Loading />
				)}
			</WikiFrame>
		);
	if (home.data.slug !== null)
		return (
			<ArticleRoute key={`home:${home.data.slug}`} slug={home.data.slug} />
		);
	return (
		<WikiFrame title="All pages">
			<section class="wiki-note" role="note">
				<div>
					<p>
						<strong>No front page yet.</strong>
					</p>
					<p class="muted">
						{owner
							? "Open a page and choose Set as home page in its ⋯ menu to show it here."
							: "The front page has not been set yet."}
					</p>
				</div>
			</section>
			<AllPages />
		</WikiFrame>
	);
}
