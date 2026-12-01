import { Badge, Empty, ErrorBox, Loading } from "@aomc-server/block-ui";
import { formatInt, formatTime } from "@aomc-server/block-ui/format";
import { useAsync } from "@aomc-server/block-ui/hooks";
import { titleOfSlug } from "@blockmap/shared/wiki";
import type {
	WikiPage,
	WikiRevision,
	WikiRevisionInfo,
} from "@blockmap/shared/wikiApi";
import { useState } from "preact/hooks";
import { api } from "../api";
import { RevertButton } from "./Article";
import { DiffView } from "./Diff";
import { call, usePaged, useWikiPage, wikiWritable } from "./data";
import { PagedFooter, WikiFrame, WikiLink } from "./Frame";
import { pageHref } from "./route";
import { goto } from "./router";

const signed = (n: number) => (n > 0 ? `+${formatInt(n)}` : formatInt(n));

/** The history of a page, and the comparison of two of its revisions (`?diff=a,b`). */
export function HistoryRoute(props: {
	slug: string;
	diff: [number, number] | null;
}) {
	const { slug, diff } = props;
	const page = useWikiPage(slug);
	const title = page.data?.found ? page.data.page.title : titleOfSlug(slug);
	return (
		<WikiFrame
			title={`History of ${title}`}
			back={{ href: pageHref(slug), label: "Page" }}
			wide
		>
			{diff && <Comparison slug={slug} older={diff[0]} newer={diff[1]} />}
			<RevisionList
				slug={slug}
				page={page.data?.found ? page.data.page : null}
			/>
		</WikiFrame>
	);
}

function Comparison(props: { slug: string; older: number; newer: number }) {
	const { slug, older, newer } = props;
	const state = useAsync(async () => {
		const [a, b] = await Promise.all([
			call(() =>
				api.api.wiki.revisions[":id"].$get({ param: { id: String(older) } }),
			),
			call(() =>
				api.api.wiki.revisions[":id"].$get({ param: { id: String(newer) } }),
			),
		]);
		return { a, b } as { a: WikiRevision; b: WikiRevision };
	}, [older, newer]);
	if (state.data === null)
		return state.error ? (
			<ErrorBox message={state.error} onRetry={state.reload} />
		) : (
			<Loading />
		);
	const { a, b } = state.data;
	return (
		<section class="page-section wiki-compare" aria-label="Comparison">
			<h2>
				Changes from revision {a.id} to {b.id}
			</h2>
			<ul class="wiki-compare-revs">
				<RevisionSummary slug={slug} rev={a} label="Older" />
				<RevisionSummary slug={slug} rev={b} label="Newer" />
			</ul>
			{a.title !== b.title && (
				<p>
					Title: <del>{a.title}</del> → <ins>{b.title}</ins>
				</p>
			)}
			{a.deleted || b.deleted ? (
				<Empty>
					One of the two revisions deleted the page, so its text is not
					compared.
				</Empty>
			) : (
				<DiffView a={a.body} b={b.body} aLabel="Older" bLabel="Newer" />
			)}
		</section>
	);
}

function RevisionSummary(props: {
	slug: string;
	rev: WikiRevision;
	label: string;
}) {
	const { rev } = props;
	return (
		<li>
			<strong>{props.label}:</strong>{" "}
			<WikiLink href={pageHref(props.slug, "view", { oldid: rev.id })}>
				#{rev.id}, {formatTime(rev.createdAt)}
			</WikiLink>{" "}
			by {rev.author.username}
			{rev.comment && <> · {rev.comment}</>}
		</li>
	);
}

/** The revisions, newest first, with two picked to compare. */
function RevisionList(props: { slug: string; page: WikiPage | null }) {
	const { slug, page } = props;
	const list = usePaged(async (cursor) => {
		const body = await call(() =>
			api.api.wiki.pages[":slug"].history.$get({
				param: { slug },
				query: { limit: "50", ...(cursor ? { before: cursor } : {}) },
			}),
		);
		return {
			items: body.revisions,
			next: body.nextBefore === null ? null : String(body.nextBefore),
		};
	}, slug);
	const [picked, setPicked] = useState<number[]>([]);
	const toggle = (id: number) =>
		setPicked((p) => {
			if (p.includes(id)) return p.filter((x) => x !== id);
			return p.length < 2 ? [...p, id] : [p[1] as number, id];
		});
	const revisions = list.items ?? [];

	return (
		<section class="page-section" aria-label="Revisions">
			<div class="toolbar">
				<button
					type="button"
					class="btn"
					disabled={picked.length !== 2}
					onClick={() => {
						const [a, b] = [...picked].sort((x, y) => x - y) as [
							number,
							number,
						];
						goto(pageHref(slug, "history", { diff: [a, b] }));
					}}
				>
					Compare the two selected
				</button>
				<span class="muted hint">
					{picked.length === 2
						? "Ready to compare."
						: "Select two revisions to compare them."}
				</span>
			</div>
			{list.items === null && !list.error && <Loading />}
			{list.items !== null && revisions.length === 0 && (
				<Empty>This page has no history.</Empty>
			)}
			{revisions.length > 0 && (
				<div class="table-wrap">
					<table class="table compact wiki-history">
						<thead>
							<tr>
								<th scope="col">
									<span class="visually-hidden">Select</span>
								</th>
								<th scope="col">When</th>
								<th scope="col">Who</th>
								<th scope="col">Summary</th>
								<th scope="col" class="num">
									Size
								</th>
								<th scope="col">
									<span class="visually-hidden">Actions</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{revisions.map((r, i) => (
								<RevisionRow
									key={r.id}
									slug={slug}
									rev={r}
									older={revisions[i + 1]}
									last={i === revisions.length - 1 && !list.hasMore}
									page={page}
									selected={picked.includes(r.id)}
									locked={picked.length === 2 && !picked.includes(r.id)}
									onToggle={() => toggle(r.id)}
								/>
							))}
						</tbody>
					</table>
				</div>
			)}
			<PagedFooter paged={list} label="Older revisions" />
		</section>
	);
}

function RevisionRow(props: {
	slug: string;
	rev: WikiRevisionInfo;
	/** The revision before this one. */
	older: WikiRevisionInfo | undefined;
	last: boolean;
	page: WikiPage | null;
	selected: boolean;
	locked: boolean;
	onToggle: () => void;
}) {
	const { rev, older, page } = props;
	const current = page !== null && !page.deleted && page.revisionId === rev.id;
	const canRevert =
		page !== null &&
		wikiWritable.value &&
		!page.deleted &&
		!rev.deleted &&
		!current;
	return (
		<tr class={current ? "wiki-current" : undefined}>
			<td>
				<input
					type="checkbox"
					checked={props.selected}
					disabled={props.locked}
					aria-label={`Select revision ${rev.id} from ${formatTime(rev.createdAt)}`}
					onChange={props.onToggle}
				/>
			</td>
			<td class="nowrap">
				<WikiLink href={pageHref(props.slug, "view", { oldid: rev.id })}>
					{formatTime(rev.createdAt)}
				</WikiLink>
				{current && (
					<>
						{" "}
						<Badge kind="ok">current</Badge>
					</>
				)}
				{rev.deleted && (
					<>
						{" "}
						<Badge kind="error">deleted</Badge>
					</>
				)}
				{!rev.deleted && (props.last || older?.deleted) && (
					<>
						{" "}
						<Badge>{props.last ? "created" : "restored"}</Badge>
					</>
				)}
				{page !== null && rev.title !== page.title && (
					<div class="muted wiki-rev-title">as “{rev.title}”</div>
				)}
			</td>
			<td>{rev.author.username}</td>
			<td>
				{rev.comment !== "" ? (
					rev.comment
				) : (
					<span class="muted">No summary</span>
				)}
			</td>
			<td class="num nowrap">
				{formatInt(rev.size)}{" "}
				<span
					class={`wiki-delta ${rev.sizeDelta > 0 ? "up" : rev.sizeDelta < 0 ? "down" : ""}`}
				>
					({signed(rev.sizeDelta)})
				</span>
			</td>
			<td class="actions nowrap">
				{older && (
					<WikiLink
						href={pageHref(props.slug, "history", { diff: [older.id, rev.id] })}
						class="btn small"
					>
						Changes
					</WikiLink>
				)}
				{canRevert && page && (
					<RevertButton page={page} revisionId={rev.id} short />
				)}
			</td>
		</tr>
	);
}
