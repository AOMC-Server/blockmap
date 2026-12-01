import {
	MAX_WIKI_IMAGE_BYTES,
	WIKI_IMAGE_TYPES,
	wikiImageType,
} from "@blockmap/shared/files";
import { api, attempt } from "../api";

/** A picture in the wiki's folder of the file library. */
export type WikiImage = {
	id: number;
	name: string;
	/** Where it loads from: anyone may load it. */
	url: string;
	bytes: number;
	createdAt: number;
};

export type ImageUpload =
	| { ok: true; image: WikiImage }
	| { ok: false; error: string };

/** What the file chooser offers. */
export const IMAGE_ACCEPT = Object.values(WIKI_IMAGE_TYPES)
	.filter((t, i, all) => all.indexOf(t) === i)
	.join(",");

/** Why a file can't be a wiki picture, or null. */
export function imageFileProblem(file: File): string | null {
	if (!wikiImageType(nameOf(file)))
		return `“${file.name}” is not a picture the wiki takes (PNG, JPEG, GIF, WebP or AVIF).`;
	if (file.size > MAX_WIKI_IMAGE_BYTES)
		return `“${file.name}” is larger than ${Math.round(MAX_WIKI_IMAGE_BYTES / 1024 / 1024)} MB.`;
	return null;
}

/** A pasted picture has a generic name ("image.png"): it gets the time instead, so names differ. */
export function nameOf(file: File): string {
	const type = file.type.split("/")[1]?.replace("jpeg", "jpg");
	const generic = /^image\.(png|jpe?g|gif|webp|avif)$/i.test(file.name);
	if (file.name && !generic) return file.name;
	const stamp = new Date()
		.toISOString()
		.replace(/\..*$/, "")
		.replace(/[T:]/g, "-");
	return `picture-${stamp}.${type ?? "png"}`;
}

/** Puts a picture in the wiki's folder; `onProgress` gets the share sent, 0 to 1. */
export function uploadImage(
	file: File,
	onProgress?: (share: number) => void,
): Promise<ImageUpload> {
	const problem = imageFileProblem(file);
	if (problem) return Promise.resolve({ ok: false, error: problem });
	return new Promise((resolve) => {
		const xhr = new XMLHttpRequest();
		xhr.open(
			"PUT",
			`/api/wiki/images?${new URLSearchParams({ name: nameOf(file) })}`,
		);
		xhr.setRequestHeader("Content-Type", "application/octet-stream");
		xhr.upload.onprogress = (e) =>
			onProgress?.(e.total > 0 ? e.loaded / e.total : 0);
		xhr.onerror = () =>
			resolve({ ok: false, error: "Network error while uploading." });
		xhr.onload = () => {
			let body: { file?: WikiImage; error?: string } | null = null;
			try {
				body = JSON.parse(xhr.responseText);
			} catch {}
			if (xhr.status === 201 && body?.file)
				resolve({ ok: true, image: body.file });
			else
				resolve({
					ok: false,
					error:
						xhr.status === 413
							? "The picture is too large."
							: xhr.status === 507
								? "The file library is full."
								: (body?.error ?? `Upload failed (${xhr.status}).`),
				});
		};
		xhr.send(file);
	});
}

/** The wiki's pictures, newest first; `q` keeps those whose name has it. */
export async function listImages(q = ""): Promise<WikiImage[]> {
	const res = await attempt(() => api.api.wiki.images.$get({ query: { q } }));
	if (!res.ok) throw new Error(res.error);
	return res.body.images;
}

/** The pictures among dropped or pasted files. */
export const imageFiles = (list: FileList | null | undefined): File[] =>
	[...(list ?? [])].filter((f) => f.type.startsWith("image/"));

/** What a picture shows, guessed from its file name: "spawn-plaza_2.png" reads as "spawn plaza 2". */
export const altFromName = (name: string) =>
	name
		.replace(/\.[a-z0-9]+$/i, "")
		.replace(/[-_]+/g, " ")
		.replace(/\s*\(\d+\)$/, "")
		.trim();
