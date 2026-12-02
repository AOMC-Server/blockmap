# Notes for coding agents

See README.md for the layout, commands and conventions. Before finishing a task run
`bun run typecheck && bun run lint && bun run test`, and `bun run build` if you touched the web app.

## Verifying UI

- **Visual check = `bun run shot`** (scripts/shot.ts, shared helpers in scripts/lib/browser.ts). Never hand-roll
  Chromium/CDP/Playwright scripts or add fixed sleeps; extend the shared files instead. A page takes about a
  second: `shot` waits for fonts, images and network quiet, not for a timer.
  - `bun run shot /wiki /wiki/Some_page --base http://localhost:3100` → `.shots/<slug>-<width>[-<role>].png` at 390
    and 1440 px, plus a report per page (status, title, console errors/warnings, page errors, failed requests).
    Exit ≠ 0 on any of those.
  - Logged in: `bun run shot:login --data <the server's data dir> --role owner|moderator|editor` once, then
    `--as owner`.
  - Interactions run in order, each followed by a settle: `--click <sel>`, `--click-text "Read more"`,
    `--click-at 720,440` (a feature on the map; centre the map on it with `/v2/?dim=…&x=…&z=…&zoom=…`), `--drag '<from> -> <to>'` (selectors), `--press Escape`,
    `--fill 'input[name=q]=text'`, `--wait <sel>`, `--eval <js>` (runs in the page and prints the result: e.g. set `window.__alive = 1`, click around, and read it back to see whether a page load happened). Also `--width 1440`, `--height`, `--full`, `--name`, and the look:
    `--mode light`, `--style xp` (bedrock, win98, xp, modern).
  - Read-only by default: writes are aborted (except POSTs that only read). `--write` allows them; only against a
    throw-away copy of the data.
  - First time on a machine: `bun run setup:browsers`.
- **LOOK at the PNGs** (read tool) before calling UI work done; a clean report doesn't mean it looks right.
- Never point anything that writes at `./data` or at a server someone else is using. For a test instance, copy the
  database (`sqlite3 data/db.sqlite ".backup <dir>/db.sqlite"`), hard-link the tiles (`cp -al data/blobs <dir>/blobs`)
  and start a server with `DATA_DIR=<dir> PORT=<free port>`. Don't stop servers you didn't start.
- `.shots/` is git-ignored.
