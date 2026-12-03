import type { MiddlewareHandler } from "hono";
import { COMPRESSIBLE_CONTENT_TYPE_REGEX } from "hono/compress";

/** Smaller bodies are sent as they are: compressing them saves less than it costs. */
const THRESHOLD = 1024;

/** Fast enough to run on every response; brotli is for the files the build compresses once. */
const ENCODINGS = ["zstd", "gzip"] as const;

type Encoding = (typeof ENCODINGS)[number];

/** The encoding to use from an Accept-Encoding header: the first of ENCODINGS it allows. */
export function chooseEncoding(header: string | undefined): Encoding | null {
	if (!header) return null;
	const accepted = new Map<string, number>();
	for (const part of header.split(",")) {
		const [name = "", ...params] = part.trim().toLowerCase().split(";");
		const q = params
			.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1])
			.find((v) => v !== undefined);
		accepted.set(name.trim(), q === undefined ? 1 : Number(q));
	}
	const wildcard = accepted.get("*");
	for (const encoding of ENCODINGS) {
		const q = accepted.get(encoding) ?? wildcard ?? 0;
		if (q > 0) return encoding;
	}
	return null;
}

/**
 * Compresses responses on their way out: text, JSON, scripts and styles, when the client takes
 * zstd or gzip. Left alone: what is already encoded (the build's pre-compressed files), event
 * streams, images and other binary types, small bodies, `no-transform`, and responses that offer
 * byte ranges (file downloads, which must keep their exact length to be resumed).
 */
export const compression: MiddlewareHandler = async (c, next) => {
	await next();
	const res = c.res;
	const type = res.headers.get("Content-Type");
	const length = res.headers.get("Content-Length");
	if (
		c.req.method === "HEAD" ||
		!res.body ||
		res.status === 204 ||
		res.status === 206 ||
		res.status === 304 ||
		res.headers.has("Content-Encoding") ||
		res.headers.has("Accept-Ranges") ||
		!type ||
		!COMPRESSIBLE_CONTENT_TYPE_REGEX.test(type) ||
		(length !== null && Number(length) < THRESHOLD) ||
		/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(
			res.headers.get("Cache-Control") ?? "",
		)
	)
		return;
	const vary = res.headers.get("Vary");
	if (vary !== "*" && !/(?:^|,)\s*accept-encoding\s*(?:,|$)/i.test(vary ?? ""))
		res.headers.set(
			"Vary",
			vary ? `${vary}, Accept-Encoding` : "Accept-Encoding",
		);
	const encoding = chooseEncoding(c.req.header("Accept-Encoding"));
	if (!encoding) return;
	// Without a length (as JSON answers are made), read the start to see whether it is worth it.
	const { small, body } =
		length === null
			? await peek(res.body, THRESHOLD)
			: { small: false, body: res.body };
	if (small) {
		c.res = new Response(body, res);
		return;
	}
	c.res = new Response(
		body.pipeThrough(
			new CompressionStream(
				encoding as CompressionFormat,
			) as unknown as TransformStream<Uint8Array, Uint8Array>,
		),
		res,
	);
	c.res.headers.delete("Content-Length");
	c.res.headers.set("Content-Encoding", encoding);
	const etag = c.res.headers.get("ETag");
	if (etag && !etag.startsWith("W/")) c.res.headers.set("ETag", `W/${etag}`);
};

/**
 * Reads up to `limit` bytes of a body. `small` is true when the body ended before that; `body` is
 * the whole body again, the bytes read first.
 */
async function peek(
	stream: ReadableStream<Uint8Array>,
	limit: number,
): Promise<{ small: boolean; body: ReadableStream<Uint8Array> }> {
	const reader = stream.getReader();
	const head: Uint8Array[] = [];
	let size = 0;
	let ended = false;
	while (size < limit) {
		const { done, value } = await reader.read();
		if (done) {
			ended = true;
			break;
		}
		head.push(value);
		size += value.byteLength;
	}
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of head) controller.enqueue(chunk);
			if (ended) controller.close();
		},
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});
	return { small: ended && size < limit, body };
}
