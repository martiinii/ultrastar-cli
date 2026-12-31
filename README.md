# UltraStar CLI

Search USDB and save UltraStar song packages from the terminal. This branch is an early rewrite.

## Run from source

Use Bun 1.5.0. Downloads also require `yt-dlp`, `ffmpeg` and `ffprobe` on your PATH.

```sh
bun install --frozen-lockfile
bun start
```

## First run

Opening the terminal UI or running your first search or download automatically registers a USDB account and signs in. Registration sends a generated username, password and placeholder email address to USDB. Review the [USDB registration terms](https://usdb.animux.de/index.php?link=lizenz) before connecting. To use your own account instead, set both `USDB_USER` and `USDB_PASS` before launch. The app never copies these overrides into the database.

The rewrite uses a new identity under `ultrastar-cli`. It does not read accounts or history from v1. The generated password is stored in plaintext in the local SQLite database. Keep that file private. The app requests owner-only access on Unix. Configuration and recent history work offline without registration.

## Terminal controls

| Where | Keys |
| --- | --- |
| Commands | **Ctrl+K** or **F1** opens the command palette. Type to filter, use **↑/↓** to select, then **Enter** to run or **Esc** to close. |
| Search | **Tab** switches fields. **Enter** searches. Leave both blank to browse recent changes. |
| Results | **↑/↓** selects a song, **←/→** changes pages, **I** shows full song details, **R** refreshes and **Esc** edits the search. |
| Download | **Enter** starts a background download or opens an active song in the queue. If the destination exists, review the path and press **Ctrl+O** to replace the song files or **Esc** to keep them. |
| Queue | **F3** opens the queue. Select a job with **↑/↓** and press **I** for full song details. **X** cancels a waiting or active job. **R** retries or downloads a saved song again. **Esc** returns to the catalog. |
| Settings | **F2** opens settings. Use **Tab** to change fields, **←/→** to adjust resolution and concurrency, **Enter** to save or **Esc** to discard. |
| Messages | **F4** opens a truncated message. Use **↑/↓** to scroll and **Esc** to close. |
| Exit | **Esc** at the search form exits. If transfers are running, confirm with **Q** to cancel them and quit. |

In terminals with mouse support, **click a result to select it** or **double-click to download**. Double-clicking a song that’s already downloading opens its queue entry. Click a transfer in the sidebar or below the catalog to manage it.

Use the wheel to scroll results, recent songs, transfers, commands and long messages. Click inside a field to place the cursor. Sidebar commands, footer shortcuts, page and settings arrows, and confirmation buttons all respond to clicks.

The queue shows progress per stream, including speed and remaining time when available. You can search and change pages while downloads run.

## Commands

Use `bun start` in place of `ultrastar` during development.

```sh
ultrastar search --artist "Example" --page 1 --json
ultrastar config set saveDir "$HOME/Karaoke"
ultrastar config set template '{{artist}}/{{title}} [{{usdbId}}]'
ultrastar config set resolution 4k
ultrastar config set concurrency 3
ultrastar config list
ultrastar recent
ultrastar config reset
```

Run `ultrastar download ID [ID ...]` with the USDB IDs of material you have permission to download. Use `--save-dir DIR`, `--template PATTERN` or `--resolution 1080p` to override settings for one invocation. Multiple IDs run concurrently. Duplicate IDs within a batch are ignored. By default four downloads run at a time.

- Resolution is a preference. Choose 480, 720, **1080** (default), 1440 or 2160 (4K). The CLI also accepts the `p` suffix and `4k`. The available formats determine the final resolution.
- The app uses the first supported YouTube embed in the USDB comments. When none is available it searches for the artist and title and picks the first suitable result out of five. Automatic matches can be wrong.
- The default destination is `./songs/{{artist}} - {{title}}`. Relative save directories resolve from the working directory on each invocation. Templates use forward slashes and support repeated `{{artist}}`, `{{title}}` and `{{usdbId}}` placeholders.
- New packages are staged and checked before moving into place. A confirmed replacement updates only `song.txt`, `video.mp4` and the optional `cover.jpg`. Other files stay in place. If no cover is available, a stale cover is removed. Noninteractive and JSON commands refuse to overwrite.
- Use `--json` for versioned output on stdout. Progress and errors go to stderr. Multi-ID results retain input order and include the path or error for each ID. Exit codes are 0 for success, 1 for a runtime error or skipped replacement, 2 for invalid usage and 130 for cancellation.

## Storage

Settings, the generated account and history live in `ultrastar.sqlite` under the platform's `ultrastar-cli` app data directory. On Linux this defaults to `~/.local/share/ultrastar-cli`. On open, pending migrations run automatically in a single transaction. SQLite schema revision 2 is the 2.0.0 baseline. Existing rewrite preview settings and history are retained. Future schema versions are rejected until the app is upgraded.

## Development

`bun run check` runs Biome, strict TypeScript and offline tests. The CLI and OpenTUI share the workflows in `src/app.ts`. USDB HTML and login live in `src/usdb.ts`, media tools in `src/media.ts`, path and commit rules in `src/library.ts`, the download queue in `src/queue.ts` and SQLite in `src/store.ts`. Append schema changes to `src/migrations.ts` in order. Never reorder published migrations.

`bun run build` creates a native executable under `dist/platform` and a Node 22+ npm launcher under `dist/launcher`. Local packages use the development version `0.0.0-local`. Pack both directories with npm and install both tarballs together in a fresh project to test without Bun.

GitHub Actions builds and checks the packed launcher on Linux x64 (glibc), macOS x64 and arm64, and Windows x64. Each launcher pins all four optional platform packages to the same version.

Only a published stable GitHub Release tagged `vX.Y.Z` enters the npm job. Before the first release, secure the GitHub `npm` environment with reviewer approval, establish ownership of `ultrastar` and the four platform names, and configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each package with the public repository, `build.yml` and environment `npm`. The job publishes with provenance and verifies the registry integrity of each platform tarball before publishing the launcher.
