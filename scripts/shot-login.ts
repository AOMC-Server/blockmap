import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROLES = ["editor", "moderator", "owner"] as const;
type Role = (typeof ROLES)[number];

const USAGE = `Creates a login for \`bun run shot --as <role>\` in a server's database.

  bun run shot:login --data /path/to/data-dir --role owner

Adds (once) a user "shot-<role>" with that role and a 30-day session, and saves the session
cookie to .shots/session-<role>. Use a COPY of the data for anything you'll change, never ./data
of a server someone relies on.`;

const { values } = parseArgs({
	options: {
		data: { type: "string" },
		role: { type: "string", default: "owner" },
		help: { type: "boolean", short: "h" },
	},
});
if (values.help || !values.data) {
	console.log(USAGE);
	process.exit(values.help ? 0 : 2);
}
const role = values.role as Role;
if (!ROLES.includes(role)) {
	console.error(`--role must be one of: ${ROLES.join(", ")}`);
	process.exit(2);
}
const dbPath = join(resolve(values.data), "db.sqlite");
if (!existsSync(dbPath)) {
	console.error(`No database at ${dbPath}`);
	process.exit(2);
}

const db = new Database(dbPath);
db.exec("PRAGMA busy_timeout = 5000");
const now = Date.now();
const userId = `shot-${role}`;
db.query(
	"INSERT OR IGNORE INTO users (id, username, avatar_url, created_at, last_login_at) VALUES (?, ?, NULL, ?, ?)",
).run(userId, `Shot ${role}`, now, now);
if (role !== "editor")
	db.query(
		"INSERT INTO members (user_id, role, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET role = excluded.role",
	).run(userId, role, now);
const value = randomBytes(32).toString("hex");
db.query("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(
	createHash("sha256").update(value).digest("hex"),
	userId,
	now + 30 * 24 * 3600 * 1000,
);
db.close();

const shotDir = join(import.meta.dir, "..", ".shots");
mkdirSync(shotDir, { recursive: true });
writeFileSync(join(shotDir, `session-${role}`), `${value}\n`);
console.log(`Saved a ${role} session for ${dbPath} to .shots/session-${role}`);
