import { Field, Modal, Segmented } from "@aomc-server/block-ui";
import { plainText, slugOf } from "@blockmap/shared/wiki";
import { useState } from "preact/hooks";
import { libraryPicturePath, type PictureLook } from "./blocks";
import { libraryImageSrc } from "./links";
import { usePageSearch } from "./pageSearch";
import "./editor.css";

const resultClass = (active: boolean) =>
	active ? "dialog-result active" : "dialog-result";

/**
 * Links to a wiki page: search the pages, pick one (or link to a title that has no page yet), and
 * say what the link shows when that is not the title. `selected` is the text in the source, which
 * becomes the shown text by default.
 */
export function WikiLinkDialog(props: {
	selected: string;
	onInsert: (title: string, label: string) => void;
	onClose: () => void;
}) {
	const [query, setQuery] = useState("");
	const [chosen, setChosen] = useState<string | null>(null);
	const [label, setLabel] = useState(props.selected.trim());
	const search = usePageSearch(query, 8);
	const q = query.trim();
	const items = search.items ?? [];
	const exact = items.some((p) => slugOf(p.title) === slugOf(q));
	const target = chosen ?? (q !== "" ? q : null);
	const insert = (title: string) => {
		const shown = label.trim();
		props.onInsert(title, shown === title ? "" : shown);
	};
	return (
		<Modal
			title="Link to a wiki page"
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						disabled={target === null}
						onClick={() => target && insert(target)}
					>
						Insert link
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<form
				class="block-builder"
				onSubmit={(e) => {
					e.preventDefault();
					if (target) insert(target);
				}}
			>
				<Field
					label="Page"
					hint="Search by title or by a word in the text. Pick a page, or keep the typed title to link to a page that does not exist yet."
				>
					<input
						type="search"
						value={query}
						placeholder="Search pages"
						autocomplete="off"
						spellcheck={false}
						onInput={(e) => {
							setQuery(e.currentTarget.value);
							setChosen(null);
						}}
					/>
				</Field>

				{search.error && (
					<p class="error-text" role="alert">
						{search.error}
					</p>
				)}
				{search.pending && q !== "" && <p class="muted">Searching…</p>}
				{items.length > 0 && (
					<ul class="dialog-results" aria-label="Pages found">
						{items.map((p) => (
							<li key={p.id}>
								<button
									type="button"
									class={resultClass(chosen === p.title)}
									aria-pressed={chosen === p.title}
									onClick={() => setChosen(p.title)}
									onDblClick={() => insert(p.title)}
								>
									<span>{p.title}</span>
									{p.summary !== "" && (
										<span class="dialog-result-summary">
											{plainText(p.summary)}
										</span>
									)}
								</button>
							</li>
						))}
					</ul>
				)}
				{q !== "" && !exact && !search.pending && (
					<ul class="dialog-results" aria-label="A new page">
						<li>
							<button
								type="button"
								class={resultClass(chosen === q)}
								aria-pressed={chosen === q}
								onClick={() => setChosen(q)}
							>
								<span>Link to “{q}”</span>
								<span class="dialog-result-summary">
									There is no page with this title yet. Its link shows as
									missing until someone creates it.
								</span>
							</button>
						</li>
					</ul>
				)}

				<Field
					label="Shown as"
					hint="Leave it empty to show the title. The text you had selected is shown here."
				>
					<input
						type="text"
						value={label}
						placeholder={target ?? "The page title"}
						maxLength={200}
						autocomplete="off"
						onInput={(e) => setLabel(e.currentTarget.value)}
					/>
				</Field>
			</form>
		</Modal>
	);
}

/**
 * A picture from the file library: its path (`/files/…`, or without the `/files`), and what it
 * shows, for people who can't see it. The preview is the picture as the page will show it.
 */
export function ImageDialog(props: {
	onInsert: (url: string, alt: string, look: PictureLook) => void;
	onClose: () => void;
}) {
	const [path, setPath] = useState("");
	const [alt, setAlt] = useState("");
	const [look, setLook] = useState<PictureLook>({});
	const url = libraryPicturePath(path);
	const src = url === null ? null : libraryImageSrc(url, location.origin);
	const insert = () => {
		if (url !== null) props.onInsert(url, alt, look);
	};
	return (
		<Modal
			title="Picture from the file library"
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						disabled={url === null}
						onClick={insert}
					>
						Insert picture
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<form
				class="block-builder"
				onSubmit={(e) => {
					e.preventDefault();
					insert();
				}}
			>
				<Field
					label="File"
					hint={
						<>
							A file in the library, such as{" "}
							<code>/files/wiki-images/spawn.png</code>. Find or upload files in{" "}
							<a href="/files/" target="_blank" rel="noopener">
								Files
							</a>
							.
						</>
					}
				>
					<input
						type="text"
						value={path}
						placeholder="/files/wiki-images/spawn.png"
						autocomplete="off"
						spellcheck={false}
						aria-invalid={path.trim() !== "" && url === null}
						onInput={(e) => setPath(e.currentTarget.value)}
					/>
				</Field>
				{path.trim() !== "" && url === null && (
					<p class="error-text" role="alert">
						That is not a file in the library. Pictures from other sites can't
						be shown.
					</p>
				)}
				{src !== null && (
					<img class="picture-preview" src={src} alt="" loading="lazy" />
				)}
				<Field
					label="What the picture shows"
					hint="For people who can't see it. Keep it short."
				>
					<input
						type="text"
						value={alt}
						maxLength={200}
						autocomplete="off"
						onInput={(e) => setAlt(e.currentTarget.value)}
					/>
				</Field>
				<PictureLookFields look={look} onChange={setLook} />
			</form>
		</Modal>
	);
}

const SIZES = ["", "75%", "50%", "33%", "240px"] as const;
const SIZE_NAMES: Record<(typeof SIZES)[number], string> = {
	"": "Natural",
	"75%": "Large",
	"50%": "Half",
	"33%": "Third",
	"240px": "Small",
};
const PLACES = ["", "left", "right", "center"] as const;
const PLACE_NAMES: Record<(typeof PLACES)[number], string> = {
	"": "Own line",
	left: "Left",
	right: "Right",
	center: "Centred",
};

/** Size, place and caption of a picture (or a map picture). */
export function PictureLookFields(props: {
	look: PictureLook;
	onChange: (look: PictureLook) => void;
}) {
	const { look } = props;
	const size = (SIZES as readonly string[]).includes(look.width ?? "")
		? (look.width ?? "")
		: "";
	return (
		<div class="picture-look">
			<Field label="Size">
				<Segmented
					label="Size"
					options={SIZES}
					names={SIZE_NAMES}
					value={size as (typeof SIZES)[number]}
					small
					onChange={(width) =>
						props.onChange({ ...look, width: width || undefined })
					}
				/>
			</Field>
			<Field
				label="Place"
				hint="Left and right let the text run beside it; on a phone it takes the whole width."
			>
				<Segmented
					label="Place"
					options={PLACES}
					names={PLACE_NAMES}
					value={look.align ?? ""}
					small
					onChange={(align) =>
						props.onChange({ ...look, align: align || undefined })
					}
				/>
			</Field>
			<Field label="Caption (optional)">
				<input
					type="text"
					value={look.caption ?? ""}
					maxLength={200}
					autocomplete="off"
					onInput={(e) =>
						props.onChange({ ...look, caption: e.currentTarget.value })
					}
				/>
			</Field>
		</div>
	);
}
