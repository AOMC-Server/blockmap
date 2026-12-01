import { Field, Modal, Segmented } from "@aomc-server/block-ui";
import { useAsync, useDebounced } from "@aomc-server/block-ui/hooks";
import { plainText, slugOf } from "@blockmap/shared/wiki";
import { useEffect, useRef, useState } from "preact/hooks";
import { libraryPicturePath, type PictureLook } from "./blocks";
import {
	altFromName,
	IMAGE_ACCEPT,
	imageFiles,
	listImages,
	uploadImage,
} from "./images";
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
 * A picture for the page: one uploaded now (chosen, dropped or pasted), one of the wiki's
 * pictures, or (for other files of the library) one by its path; then what it shows, for people
 * who can't see it, and its size, place and caption. `pictureOnly` leaves out size, place and
 * caption (the page's own picture).
 */
export function ImageDialog(props: {
	onInsert: (url: string, alt: string, look: PictureLook) => void;
	onClose: () => void;
	pictureOnly?: boolean;
	title?: string;
}) {
	const [url, setUrl] = useState<string | null>(null);
	const [alt, setAlt] = useState("");
	const [look, setLook] = useState<PictureLook>({});
	const [path, setPath] = useState("");
	const [uploading, setUploading] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [dragging, setDragging] = useState(false);
	const shownQuery = useDebounced(query.trim(), 250);
	const [tick, setTick] = useState(0);
	const images = useAsync(() => listImages(shownQuery), [shownQuery, tick]);
	const src = url === null ? null : libraryImageSrc(url, location.origin);
	const fileInput = useRef<HTMLInputElement>(null);
	const dropZone = useRef<HTMLElement>(null);

	const upload = async (file: File) => {
		setError(null);
		setUploading(0);
		const res = await uploadImage(file, setUploading);
		setUploading(null);
		if (!res.ok) {
			setError(res.error);
			return;
		}
		setUrl(res.image.url);
		if (alt === "") setAlt(altFromName(res.image.name));
		setTick((n) => n + 1);
	};

	// Dropping a picture on the zone uploads it.
	useEffect(() => {
		const el = dropZone.current;
		if (!el) return;
		const over = (e: DragEvent) => {
			e.preventDefault();
			setDragging(true);
		};
		const leave = () => setDragging(false);
		const drop = (e: DragEvent) => {
			e.preventDefault();
			setDragging(false);
			const file = imageFiles(e.dataTransfer?.files)[0];
			if (file) void upload(file);
		};
		el.addEventListener("dragover", over);
		el.addEventListener("dragleave", leave);
		el.addEventListener("drop", drop);
		return () => {
			el.removeEventListener("dragover", over);
			el.removeEventListener("dragleave", leave);
			el.removeEventListener("drop", drop);
		};
	});

	// Pasting a picture anywhere in the dialog uploads it.
	useEffect(() => {
		const onPaste = (e: ClipboardEvent) => {
			const file = imageFiles(e.clipboardData?.files)[0];
			if (!file) return;
			e.preventDefault();
			void upload(file);
		};
		document.addEventListener("paste", onPaste);
		return () => document.removeEventListener("paste", onPaste);
	});

	const insert = () => {
		if (url !== null) props.onInsert(url, alt, look);
	};

	return (
		<Modal
			title={props.title ?? "Picture"}
			wide
			onClose={props.onClose}
			footer={
				<>
					<button
						type="button"
						class="btn primary"
						disabled={url === null || uploading !== null}
						onClick={insert}
					>
						{props.pictureOnly ? "Use picture" : "Insert picture"}
					</button>
					<button type="button" class="btn" onClick={props.onClose}>
						Cancel
					</button>
				</>
			}
		>
			<div class="block-builder picture-dialog">
				<section
					ref={dropZone}
					aria-label="Upload a picture"
					class={dragging ? "picture-drop dragging" : "picture-drop"}
				>
					{uploading !== null ? (
						<p>Uploading… {Math.round(uploading * 100)}%</p>
					) : (
						<>
							<p>
								<strong>Drop a picture here</strong> or paste one
							</p>
							<button
								type="button"
								class="btn small"
								onClick={() => fileInput.current?.click()}
							>
								Choose a file…
							</button>
							<p class="hint">
								PNG, JPEG, GIF, WebP or AVIF. It goes in the library's Wiki
								folder, where everyone can see it.
							</p>
						</>
					)}
					<input
						ref={fileInput}
						type="file"
						accept={IMAGE_ACCEPT}
						hidden
						onChange={(e) => {
							const file = e.currentTarget.files?.[0];
							e.currentTarget.value = "";
							if (file) void upload(file);
						}}
					/>
				</section>
				{error && (
					<p class="error-text" role="alert">
						{error}
					</p>
				)}

				<div class="picture-library">
					<div class="picture-library-head">
						<span class="label">Or one of the wiki's pictures</span>
						<input
							type="search"
							value={query}
							placeholder="Search by name"
							aria-label="Search the wiki's pictures"
							onInput={(e) => setQuery(e.currentTarget.value)}
						/>
					</div>
					{images.error && <p class="error-text">{images.error}</p>}
					{images.data?.length === 0 && (
						<p class="muted">
							{shownQuery ? "No picture has that name." : "No pictures yet."}
						</p>
					)}
					{images.data && images.data.length > 0 && (
						<ul class="picture-grid">
							{images.data.map((img) => (
								<li key={img.id}>
									<button
										type="button"
										class={
											img.url === url
												? "plain picture-tile selected"
												: "plain picture-tile"
										}
										aria-pressed={img.url === url}
										title={img.name}
										onClick={() => {
											setUrl(img.url);
											if (alt === "") setAlt(altFromName(img.name));
										}}
									>
										<img src={img.url} alt="" loading="lazy" />
										<span>{img.name}</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</div>

				<details class="picture-path">
					<summary>Another file of the library, by its path</summary>
					<input
						type="text"
						value={path}
						placeholder="/files/folder/picture.png"
						autocomplete="off"
						spellcheck={false}
						onInput={(e) => {
							setPath(e.currentTarget.value);
							setUrl(libraryPicturePath(e.currentTarget.value));
						}}
					/>
					<p class="hint">
						Only people who are logged in can see files outside the Wiki folder.
					</p>
				</details>

				{src !== null && (
					<div class="picture-chosen">
						<img class="picture-preview" src={src} alt="" />
						<div class="picture-chosen-fields">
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
							{!props.pictureOnly && (
								<PictureLookFields look={look} onChange={setLook} />
							)}
						</div>
					</div>
				)}
			</div>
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
