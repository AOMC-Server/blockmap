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
import { call, useWikiPage, wikiWritable } from "./data";
import { WikiFrame, WikiLink } from "./Frame";
import { revisionNumbers, useRevisions } from "./revisionList";
import { pageHref } from "./route";
import { goto } from "./router";

const signed = (n: number) => (n > 0 ? `+${formatInt(n)}` : formatInt(n));

/**
 * The history of a page, and the comparison of two of its revisions (`?diff=a,b`). Revisions are
 * numbered on their page (1 is the first), not by their address.
 */
export function HistoryRoute(props: {
	slug: string;
	diff: [number, number] | null;
}) {
	const { slug, diff } = props;
	const page = useWikiPage(slug);
	const live = page.data?.found ? page.data.page : null;
	const title = live ? live.title : titleOfSlug(slug);
	return (
		<WikiFrame title={title} article={{ slug, view: "history", page: live }}>
			<RevisionHistory slug={slug} page={live} diff={diff} />
		</WikiFrame>
	);
}

/** The revisions, newest first, with two picked to compare. */
function RevisionHistory(props: {
	slug: string;
	page: WikiPage | null;
	diff: [number, number] | null;
}) {
	const { slug, page, diff } = props;
	const history = useRevisions(slug);
	const [picked, setPicked] = useState<number[]>([]);
	const revisions = history.data ?? [];
	const numbers = revisionNumbers(revisions);
	const toggle = (id: number) =>
		setPicked((p) => {
			if (p.includes(id)) return p.filter((x) => x !== id);
			return p.length < 2 ? [...p, id] : [p[1] as number, id];
		});

	return (
		<>
			{diff && (
				<Comparison
					slug={slug}
					older={diff[0]}
					newer={diff[1]}
					numbers={numbers}
				/>
			)}
			<section class="page-section" aria-label="Revisions">
				<h2>History</h2>
				{history.data === null && !history.error && <Loading />}
				{history.error && (
					<ErrorBox message={history.error} onRetry={history.reload} />
				)}
				{history.data !== null && revisions.length === 0 && (
					<Empty>This page has no history.</Empty>
				)}
				{revisions.length > 0 && (
					<>
						<div class="toolbar wiki-compare-bar">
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
							<span class="hint">
								{picked.length === 2
									? "Ready to compare."
									: "Select two revisions to compare them."}
							</span>
						</div>
						<div class="table-wrap">
							<table class="table compact wiki-history">
								<thead>
									<tr>
										<th scope="col">
											<span class="visually-hidden">Select</span>
										</th>
										<th scope="col" class="num">
											Rev.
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
											number={numbers.get(r.id) ?? 0}
											older={revisions[i + 1]}
											page={page}
											selected={picked.includes(r.id)}
											locked={picked.length === 2 && !picked.includes(r.id)}
											onToggle={() => toggle(r.id)}
										/>
									))}
								</tbody>
							</table>
						</div>
					</>
				)}
			</section>
		</>
	);
}

/** Two revisions side by side: their summaries, and the text that changed between them. */
function Comparison(props: {
	slug: string;
	older: number;
	newer: number;
	numbers: ReadonlyMap<number, number>;
}) {
	const { slug, older, newer, numbers } = props;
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
	const label = (id: number) =>
		numbers.has(id) ? `revision ${numbers.get(id)}` : "a revision";
	return (
		<section class="page-section wiki-compare" aria-label="Comparison">
			<h2>
				Changes from {label(a.id)} to {label(b.id)}
			</h2>
			<ul class="wiki-compare-revs">
				<RevisionSummary
					slug={slug}
					rev={a}
					number={numbers.get(a.id)}
					label="Older"
				/>
				<RevisionSummary
					slug={slug}
					rev={b}
					number={numbers.get(b.id)}
					label="Newer"
				/>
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
	number: number | undefined;
	label: string;
}) {
	const { rev, number } = props;
	return (
		<li>
			<strong>{props.label}:</strong>{" "}
			<WikiLink href={pageHref(props.slug, "view", { oldid: rev.id })}>
				{number ? `Revision ${number}` : "Revision"},{" "}
				{formatTime(rev.createdAt)}
			</WikiLink>{" "}
			by {rev.author.username}
			{rev.comment && <> · {rev.comment}</>}
		</li>
	);
}

function RevisionRow(props: {
	slug: string;
	rev: WikiRevisionInfo;
	/** The revision's number on the page; 1 is the first one made. */
	number: number;
	/** The revision before this one. */
	older: WikiRevisionInfo | undefined;
	page: WikiPage | null;
	selected: boolean;
	locked: boolean;
	onToggle: () => void;
}) {
	const { rev, older, page, number } = props;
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
					aria-label={`Select revision ${number} from ${formatTime(rev.createdAt)}`}
					onChange={props.onToggle}
				/>
			</td>
			<td class="num nowrap">{number}</td>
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
				{!rev.deleted && (number === 1 || older?.deleted) && (
					<>
						{" "}
						<Badge>{number === 1 ? "created" : "restored"}</Badge>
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
