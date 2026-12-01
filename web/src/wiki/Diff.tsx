import { Empty } from "@aomc-server/block-ui";
import { type DiffOp, diffRows } from "@blockmap/shared/diff";
import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { collapseDiff, hasChanges } from "./diffBlocks";

/** The words of a changed line: what stayed, and what was taken out or put in (highlighted). */
function Words(props: { ops: DiffOp[]; side: "remove" | "add" }) {
	return (
		<>
			{props.ops
				.filter(
					(op) => op.kind !== (props.side === "remove" ? "add" : "remove"),
				)
				.map((op, i) =>
					op.kind === "same" ? (
						<Fragment key={i}>{op.text}</Fragment>
					) : (
						<mark key={i} class={`wiki-diff-${op.kind}`}>
							{op.text}
						</mark>
					),
				)}
		</>
	);
}

/**
 * Two texts compared line by line: removed lines, added lines, and the words changed within a
 * changed line. Long unchanged stretches are folded; open one to see it.
 */
export function DiffView(props: {
	/** The text the change starts from. */
	a: string;
	/** The text the change ends with. */
	b: string;
	/** Who wrote each side, for the screen reader and the sign of each line. */
	aLabel: string;
	bLabel: string;
}) {
	const { a, b, aLabel, bLabel } = props;
	const rows = useMemo(() => diffRows(a, b), [a, b]);
	const items = useMemo(() => collapseDiff(rows), [rows]);
	const [open, setOpen] = useState<ReadonlySet<number>>(new Set());

	if (!hasChanges(rows)) return <Empty>The text is the same.</Empty>;
	const toggle = (i: number) =>
		setOpen((s) => {
			const next = new Set(s);
			if (!next.delete(i)) next.add(i);
			return next;
		});

	const block = (
		kind: "same" | "remove" | "add",
		text: string,
		key: number,
	) => (
		<div key={key} class={`wiki-diff-block wiki-diff-${kind}`}>
			{kind !== "same" && (
				<span class="visually-hidden">
					{kind === "remove" ? `${aLabel}: ` : `${bLabel}: `}
				</span>
			)}
			<span class="wiki-diff-sign" aria-hidden="true">
				{kind === "remove" ? "−" : kind === "add" ? "+" : " "}
			</span>
			<span class="wiki-diff-text">{text}</span>
		</div>
	);

	return (
		<div class="wiki-diff">
			{items.map((item, i) => {
				if (item.kind === "same")
					return block("same", item.lines.join("\n"), i);
				if (item.kind === "gap") {
					const expanded = open.has(i);
					return expanded ? (
						block("same", item.lines.join("\n"), i)
					) : (
						<button
							key={i}
							type="button"
							class="wiki-diff-gap"
							onClick={() => toggle(i)}
						>
							{item.lines.length} unchanged lines
						</button>
					);
				}
				const { row } = item;
				if (row.kind === "remove") return block("remove", row.text, i);
				if (row.kind === "add") return block("add", row.text, i);
				return (
					<Fragment key={i}>
						<div class="wiki-diff-block wiki-diff-remove">
							<span class="visually-hidden">{`${aLabel}: `}</span>
							<span class="wiki-diff-sign" aria-hidden="true">
								−
							</span>
							<span class="wiki-diff-text">
								<Words ops={row.ops} side="remove" />
							</span>
						</div>
						<div class="wiki-diff-block wiki-diff-add">
							<span class="visually-hidden">{`${bLabel}: `}</span>
							<span class="wiki-diff-sign" aria-hidden="true">
								+
							</span>
							<span class="wiki-diff-text">
								<Words ops={row.ops} side="add" />
							</span>
						</div>
					</Fragment>
				);
			})}
		</div>
	);
}
