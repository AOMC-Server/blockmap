import type { Role, TokenScope } from "@blockmap/shared";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** POSTs that only read: they carry their question in the body. */
const READ_POSTS = /^\/api\/wiki\/(resolve|directive)\/?$/;

export const isRead = (method: string, path = "") =>
	READ_METHODS.has(method) || (method === "POST" && READ_POSTS.test(path));

/**
 * The scope a token needs for a write to `path`. Writes not listed here are session only, so a
 * new endpoint stays out of reach of tokens until it is given a scope.
 */
const WRITE_SCOPES: [RegExp, TokenScope][] = [
	[/^\/api\/dimensions\/[^/]+\/uploads\/?$/, "upload"],
	[/^\/api\/revisions\/[^/]+\/?$/, "upload"],
	[/^\/api\/dimensions(\/[^/]+)?\/?$/, "moderate"],
	[/^\/api\/files\/folders\/[^/]+\/grants(\/.*)?$/, "moderate"],
	[/^\/api\/files(\/.*)?$/, "upload"],
	[/^\/api\/layers(\/.*)?$/, "features"],
	[/^\/api\/features(\/.*)?$/, "features"],
	[/^\/api\/wiki\/home\/?$/, "manage"],
	[/^\/api\/wiki(\/.*)?$/, "wiki"],
	[/^\/api\/players\/?$/, "features"],
	[/^\/api\/players\/[^/]+\/page\/?$/, "wiki"],
	[/^\/api\/players\/[^/]+\/page\/move\/?$/, "moderate"],
	[/^\/api\/players\/[^/]+(\/refresh)?\/?$/, "moderate"],
	// Revoking: layer invites need `features`; map invites need an owner, which needs `manage`.
	[/^\/api\/invites\/\d+\/?$/, "features"],
	// Layer invites need only this; acceptInvite refuses map invites to tokens without `manage`.
	[/^\/api\/invites\/[^/]+\/accept\/?$/, "features"],
	[/^\/api\/invites\/?$/, "manage"],
	[/^\/api\/members(\/.*)?$/, "manage"],
	[/^\/api\/map\/?$/, "manage"],
	[/^\/api\/admin\/uploads\/purge-failed\/?$/, "moderate"],
	[/^\/api\/admin(\/.*)?$/, "manage"],
	// Anyone may make a short link, even without logging in.
	[/^\/api\/links\/?$/, "read"],
];

export function writeScopeFor(
	path: string,
	method?: string,
): TokenScope | null {
	// Deleting a dimension is an owner's act, unlike the rest of dimension management.
	if (method === "DELETE" && /^\/api\/dimensions\/[^/]+\/?$/.test(path))
		return "manage";
	// Linking a player to a page is an edit of the player, which the features scope covers.
	if (method === "PATCH" && /^\/api\/players\/[^/]+\/?$/.test(path))
		return "features";
	for (const [pattern, scope] of WRITE_SCOPES) {
		if (pattern.test(path)) return scope;
	}
	return null;
}

/** The highest role a token's scopes let it act with when writing. */
export function roleCap(scopes: readonly TokenScope[]): Role {
	if (scopes.includes("manage")) return "owner";
	if (scopes.includes("moderate")) return "moderator";
	return "editor";
}

/** Endpoints that answer as the token's user even without `read`. */
const IDENTITY_PATHS = new Set(["/api/me", "/api/me/"]);

/**
 * For token requests: GETs without `read` are answered as to an anonymous visitor, and writes
 * need the scope of their endpoint. Runs after authMiddleware.
 */
export const scopeMiddleware = createMiddleware<AppEnv>(async (c, next) => {
	const scopes = c.var.scopes;
	if (c.var.authVia !== "token" || !scopes) return next();

	if (isRead(c.req.method, c.req.path)) {
		if (!scopes.includes("read") && !IDENTITY_PATHS.has(c.req.path)) {
			c.set("user", null);
			c.set("authVia", null);
		}
		return next();
	}

	if (!c.req.path.startsWith("/api/")) return next();
	// Token management checks for a session itself, with a clearer message.
	if (/^\/api\/tokens(\/.*)?$/.test(c.req.path)) return next();
	const needed = writeScopeFor(c.req.path, c.req.method);
	if (!needed) {
		return c.json({ error: "this endpoint needs a browser session" }, 403);
	}
	if (!scopes.includes(needed)) {
		return c.json({ error: `this token lacks the "${needed}" scope` }, 403);
	}
	return next();
});
