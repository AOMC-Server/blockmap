import { useEffect, useId, useRef, useState } from "preact/hooks";
import { ImageDialog } from "./EditorDialogs";
import {
	isPropertyKey,
	normalizeKey,
	type Property,
	readFrontMatter,
	sameProperties,
	validProperties,
	writeFrontMatter,
} from "./frontMatter";
import "./editor.css";

type Row = Property & { id: number };

const HINTS: Record<string, string> = {
	tags: "spawn, plaza, build",
	image: "/files/wiki-images/picture.png",
};

/** The properties of a page, as rows. They are the block at the top of the source, kept in step. */
export function PropertiesForm(props: {
	body: string;
	onChange: (body: string) => void;
}) {
	const { body, onChange } = props;
	const nextId = useRef(0);
	const newRow = (p: Property): Row => ({ ...p, id: nextId.current++ });
	const [rows, setRows] = useState<Row[]>(() =>
		readFrontMatter(body).properties.map(newRow),
	);
	const listId = useId();
	const [picking, setPicking] = useState<number | null>(null);
	const idBase = useId();

	// The source changed by other means (typing in it): show what it now says. The rows typed here
	// already match what was written, so they are left alone.
	useEffect(() => {
		const fromSource = readFrontMatter(body).properties;
		if (!sameProperties(fromSource, validProperties(rows)))
			setRows(fromSource.map(newRow));
	}, [body]);

	const update = (next: Row[]) => {
		setRows(next);
		onChange(writeFrontMatter(body, validProperties(next)));
	};

	const focus = (id: number, part: "key" | "value") =>
		document.getElementById(`${idBase}-${part}-${id}`)?.focus();

	/** A named property is added once: a second "+ tags" goes to the one there is. */
	const add = (key: string) => {
		const existing =
			key === "" ? undefined : rows.find((r) => normalizeKey(r.key) === key);
		if (existing) {
			focus(existing.id, "value");
			return;
		}
		const row = newRow({ key, value: "" });
		update([...rows, row]);
		requestAnimationFrame(() => focus(row.id, key === "" ? "key" : "value"));
	};

	const change = (id: number, patch: Partial<Property>) =>
		update(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

	const remove = (id: number) => update(rows.filter((r) => r.id !== id));

	return (
		<section class="editor-section" aria-labelledby={`${idBase}-title`}>
			<div class="editor-section-head">
				<h2 id={`${idBase}-title`}>Properties</h2>
				<p class="hint">
					Facts about the page, shown in its box at the top. <code>tags</code>{" "}
					lists its tags and <code>image</code> is its picture.
				</p>
			</div>

			{rows.length === 0 ? (
				<p class="muted editor-props-empty">No properties.</p>
			) : (
				<>
					<div class="editor-props-head" aria-hidden="true">
						<span class="label">Name</span>
						<span class="label">Value</span>
						<span />
					</div>
					<ul class="editor-prop-list">
						{rows.map((row) => {
							const key = normalizeKey(row.key);
							const invalid = row.key.trim() !== "" && !isPropertyKey(key);
							return (
								<li key={row.id} class="editor-prop-item">
									<div class="editor-prop">
										<input
											id={`${idBase}-key-${row.id}`}
											type="text"
											list={listId}
											value={row.key}
											placeholder="name"
											aria-label="Property name"
											aria-invalid={invalid}
											autocomplete="off"
											spellcheck={false}
											maxLength={40}
											onInput={(e) =>
												change(row.id, { key: e.currentTarget.value })
											}
										/>
										<div class="editor-prop-value">
											<input
												id={`${idBase}-value-${row.id}`}
												type="text"
												value={row.value}
												placeholder={HINTS[key] ?? "text"}
												aria-label={`Value of ${key || "the property"}`}
												autocomplete="off"
												onInput={(e) =>
													change(row.id, { value: e.currentTarget.value })
												}
											/>
											{key === "image" && (
												<button
													type="button"
													class="btn small"
													onClick={() => setPicking(row.id)}
												>
													Choose…
												</button>
											)}
										</div>
										<button
											type="button"
											class="btn small"
											aria-label={`Remove ${key || "this property"}`}
											title="Remove"
											onClick={() => remove(row.id)}
										>
											×
										</button>
										{invalid && (
											<p class="error-text editor-prop-error" role="alert">
												Names use letters, digits, spaces and hyphens.
											</p>
										)}
									</div>
								</li>
							);
						})}
					</ul>
				</>
			)}
			<datalist id={listId}>
				<option value="tags" />
				<option value="image" />
			</datalist>

			<div class="group editor-props-actions">
				<button type="button" class="btn small" onClick={() => add("")}>
					+ Add property
				</button>
				<button type="button" class="btn small" onClick={() => add("tags")}>
					+ tags
				</button>
				<button type="button" class="btn small" onClick={() => add("image")}>
					+ image
				</button>
			</div>
			{picking !== null && (
				<ImageDialog
					title="The page's picture"
					pictureOnly
					onClose={() => setPicking(null)}
					onInsert={(url) => {
						change(picking, { value: url });
						setPicking(null);
					}}
				/>
			)}
		</section>
	);
}
