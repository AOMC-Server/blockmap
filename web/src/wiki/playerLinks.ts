import { isPlayerTitle, PLAYER_PREFIX } from "@blockmap/shared/wiki";

/** The Minecraft name in the slug of a player's page (`Player:Steve_01`), or null for any other page. */
export function playerOfSlug(slug: string): string | null {
	if (!isPlayerTitle(slug)) return null;
	const name = slug.slice(PLAYER_PREFIX.length).trim().replaceAll(" ", "_");
	return name === "" ? null : name;
}

/**
 * Where the head of the player a link is to loads from: by UUID when the link has one (it stays
 * right through a rename), else by name; null for a link to any other page.
 */
export function playerHeadUrl(
	slug: string,
	uuid?: string | null,
): string | null {
	const name = playerOfSlug(slug);
	if (name === null) return null;
	const key = uuid ?? `name:${name}`;
	return `/api/players/${encodeURIComponent(key)}/head.png`;
}
