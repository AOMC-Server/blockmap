import { normalizeUuid } from "@blockmap/shared";
import sharp from "sharp";

const NAME_API = "https://api.mojang.com/users/profiles/minecraft/";
const PROFILE_API =
	"https://sessionserver.mojang.com/session/minecraft/profile/";
/** Mojang answers each lookup the same for a while; this spares its rate limit while someone types. */
const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 8000;

/** Mojang could not be reached or did not answer properly; worth trying again later. */
export class MojangUnavailable extends Error {}

export type MojangProfile = {
	/** Dashed lowercase UUID. */
	uuid: string;
	name: string;
	/** The skin's texture URL; null for a default skin. */
	skinUrl: string | null;
	/** Whether the skin has the slim (3 pixel) arms. */
	slim?: boolean;
};

export type Mojang = ReturnType<typeof createMojang>;

export function createMojang(fetchFn: typeof fetch = fetch) {
	const cache = new Map<string, { at: number; value: unknown }>();

	async function get(url: string, fresh = false): Promise<unknown | null> {
		const hit = cache.get(url);
		if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
		let res: Response;
		try {
			res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		} catch (err) {
			throw new MojangUnavailable(String(err));
		}
		let value: unknown | null;
		if (res.status === 204 || res.status === 404) value = null;
		else if (res.ok) value = await res.json().catch(() => null);
		else throw new MojangUnavailable(`Mojang answered ${res.status}`);
		if (cache.size > 1000) cache.clear();
		cache.set(url, { at: Date.now(), value });
		return value;
	}

	/** The profile with the given UUID, or null if there is no such account. `fresh` skips the cache. */
	async function byUuid(
		uuid: string,
		fresh = false,
	): Promise<MojangProfile | null> {
		const body = (await get(
			PROFILE_API + normalizeUuid(uuid).replaceAll("-", ""),
			fresh,
		)) as {
			id?: string;
			name?: string;
			properties?: { name: string; value: string }[];
		} | null;
		if (!body?.id || !body.name) return null;
		return {
			uuid: normalizeUuid(body.id),
			name: body.name,
			...skinOf(body.properties ?? []),
		};
	}

	/** The account that has the name now, or null if nobody has it. */
	async function byName(name: string): Promise<MojangProfile | null> {
		const body = (await get(NAME_API + encodeURIComponent(name))) as {
			id?: string;
		} | null;
		if (!body?.id) return null;
		return byUuid(body.id);
	}

	/** Just the UUID and exact name of the account that has the name now (one request, no skin). */
	async function idByName(
		name: string,
	): Promise<{ uuid: string; name: string } | null> {
		const body = (await get(NAME_API + encodeURIComponent(name))) as {
			id?: string;
			name?: string;
		} | null;
		if (!body?.id) return null;
		return { uuid: normalizeUuid(body.id), name: body.name ?? name };
	}

	/** The skin PNG at `url`. */
	async function skin(url: string): Promise<Buffer> {
		let res: Response;
		try {
			res = await fetchFn(url.replace(/^http:/, "https:"), {
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
		} catch (err) {
			throw new MojangUnavailable(String(err));
		}
		if (!res.ok) throw new MojangUnavailable(`skin answered ${res.status}`);
		return Buffer.from(await res.arrayBuffer());
	}

	return { byUuid, byName, idByName, skin };
}

function skinOf(properties: { name: string; value: string }[]): {
	skinUrl: string | null;
	slim: boolean;
} {
	const none = { skinUrl: null, slim: false };
	const textures = properties.find((p) => p.name === "textures");
	if (!textures) return none;
	try {
		const decoded = JSON.parse(
			Buffer.from(textures.value, "base64").toString("utf8"),
		) as {
			textures?: {
				SKIN?: { url?: string; metadata?: { model?: string } };
			};
		};
		const skin = decoded.textures?.SKIN;
		const url = skin?.url;
		return typeof url === "string" &&
			/^https?:\/\/textures\.minecraft\.net\//.test(url)
			? { skinUrl: url, slim: skin?.metadata?.model === "slim" }
			: none;
	} catch {
		return none;
	}
}

/**
 * The 8x8 face of a skin (64x64, or 64x32 from before 1.8) with the hat layer over it, as a PNG.
 */
export async function headFromSkin(skin: Buffer): Promise<Buffer> {
	const img = sharp(skin).ensureAlpha();
	const meta = await img.metadata();
	if (meta.width !== 64 || (meta.height !== 64 && meta.height !== 32))
		throw new Error(`unexpected skin size ${meta.width}x${meta.height}`);
	const face = await sharp(skin)
		.ensureAlpha()
		.extract({ left: 8, top: 8, width: 8, height: 8 })
		.png()
		.toBuffer();
	const hat = await sharp(skin)
		.ensureAlpha()
		.extract({ left: 40, top: 8, width: 8, height: 8 })
		.raw()
		.toBuffer();
	// Some old skins fill the hat area with an opaque colour; Minecraft then ignores it.
	let opaque = true;
	for (let i = 3; i < hat.length; i += 4) if (hat[i] !== 255) opaque = false;
	if (opaque) return face;
	return sharp(face)
		.composite([
			{
				input: hat,
				raw: { width: 8, height: 8, channels: 4 },
				left: 0,
				top: 0,
			},
		])
		.png()
		.toBuffer();
}

// Steve's face, for players whose skin is a default one or has not been fetched yet.
const S = "c49a6c"; // skin
const H = "2f1f0f"; // hair
const E = "ffffff"; // eye white
const P = "523d89"; // pupil
const M = "6a4030"; // mouth
const N = "946644"; // nose
// biome-ignore format: a picture
const STEVE = [
	H, H, H, H, H, H, H, H,
	H, H, H, H, H, H, H, H,
	H, S, S, S, S, S, S, H,
	S, S, S, S, S, S, S, S,
	S, E, P, S, S, P, E, S,
	S, S, S, N, N, S, S, S,
	S, S, M, S, S, M, S, S,
	S, S, M, M, M, M, S, S,
];

let steve: Promise<Buffer> | undefined;
/** The face shown when a player's own head is not known. */
export function defaultHead(): Promise<Buffer> {
	steve ??= sharp(
		Buffer.from(
			STEVE.flatMap((hex) => [
				Number.parseInt(hex.slice(0, 2), 16),
				Number.parseInt(hex.slice(2, 4), 16),
				Number.parseInt(hex.slice(4, 6), 16),
			]),
		),
		{ raw: { width: 8, height: 8, channels: 3 } },
	)
		.png()
		.toBuffer();
	return steve;
}

// A plain Steve for players whose skin is a default one or has not been fetched yet.
const SHIRT: [number, number, number] = [0, 160, 170];
const PANTS: [number, number, number] = [60, 60, 150];
const SKIN: [number, number, number] = [196, 154, 108];
const HAIR: [number, number, number] = [47, 31, 15];

let steveSkin: Promise<Buffer> | undefined;
/** A whole 64x64 skin for the body picture of a player without one. */
export function defaultSkin(): Promise<Buffer> {
	steveSkin ??= (() => {
		const px = Buffer.alloc(64 * 64 * 4);
		const fill = (
			x: number,
			y: number,
			w: number,
			h: number,
			c: readonly number[],
		) => {
			for (let j = y; j < y + h; j++)
				for (let i = x; i < x + w; i++) {
					const k = (j * 64 + i) * 4;
					px[k] = c[0] as number;
					px[k + 1] = c[1] as number;
					px[k + 2] = c[2] as number;
					px[k + 3] = 255;
				}
		};
		fill(0, 0, 32, 16, SKIN);
		fill(0, 0, 32, 8, HAIR);
		fill(0, 8, 8, 8, HAIR);
		fill(16, 8, 8, 8, HAIR);
		for (let i = 0; i < 64; i++) {
			const hex = STEVE[i] as string;
			fill(8 + (i % 8), 8 + Math.floor(i / 8), 1, 1, [
				Number.parseInt(hex.slice(0, 2), 16),
				Number.parseInt(hex.slice(2, 4), 16),
				Number.parseInt(hex.slice(4, 6), 16),
			]);
		}
		fill(16, 16, 24, 16, SHIRT);
		fill(40, 16, 16, 16, SKIN);
		fill(40, 16, 16, 6, SHIRT);
		fill(0, 16, 16, 16, PANTS);
		fill(16, 48, 16, 16, PANTS);
		fill(32, 48, 16, 16, SKIN);
		fill(32, 48, 16, 6, SHIRT);
		return sharp(px, { raw: { width: 64, height: 64, channels: 4 } })
			.png()
			.toBuffer();
	})();
	return steveSkin;
}
