# UltraStar CLI

Search USDB and save UltraStar song packages from the terminal. This branch is an early rewrite.

## Run from source

Use Bun 1.5.0. Downloads also require `yt-dlp`, `ffmpeg` and `ffprobe` on your PATH.

```sh
bun install --frozen-lockfile
bun start
```

Set `USDB_USER` and `USDB_PASS` in your environment for catalog access. If both are absent, the app reads the old `ultrascrap-cli` cache's `credentials.json`. It never registers accounts. Local configuration and history work offline.

In the terminal UI, **Tab** changes fields, **Enter** searches, and **F2** edits library settings. Leave both search fields empty to browse recent changes. Use **↑/↓** to select a result, **←/→** to change pages, **R** to refresh, and **Enter** to review and confirm a download. **Esc** cancels work, backs out, or exits.

## Commands

Use `bun start` in place of `ultrastar` during development.

```sh
ultrastar search --artist "Example" --page 1 --json
ultrastar config set saveDir "$HOME/Karaoke"
ultrastar config set template '{{artist}}/{{title}} [{{usdbId}}]'
ultrastar config list
ultrastar recent
ultrastar config reset
```

Run `ultrastar download ID` with a USDB ID for material you have permission to download. Use `--save-dir DIR` and `--template PATTERN` to override settings for one download. Add `--json` to a command for versioned output on stdout. Progress and errors go to stderr. Exit codes are 0 for success, 1 for a runtime error, 2 for invalid usage, and 130 for cancellation.

- The default destination is `./songs/{{artist}} - {{title}}`. Relative save directories resolve from the working directory on each invocation. Templates use forward slashes and support repeated `{{artist}}`, `{{title}}` and `{{usdbId}}` placeholders. Each segment uses the legacy filename cleanup rules.
- A download uses the first supported YouTube embed in the USDB comments. It requires a linked source and handles one song at a time. It stages `song.txt`, an MP4 up to 1080p and an optional JPEG, validates the streams, then renames the directory. Existing destinations cause an error.
- Drizzle stores settings and recent history in `ultrastar.sqlite` under the platform's `ultrastar-cli` app data directory. On Linux this defaults to `~/.local/share/ultrastar-cli`. Existing song folders and legacy `downloaded.json` files are left alone. Legacy history import is pending.

## Development

`bun run check` runs Biome, strict TypeScript and offline tests. The CLI and OpenTUI share the workflows in `src/app.ts`. USDB HTML and login live in `src/usdb.ts`, media tools in `src/media.ts`, path and commit rules in `src/library.ts`, and SQLite in `src/store.ts`.

`bun run build` creates a native executable under `dist/platform` and a Node 22+ npm launcher under `dist/launcher`. Local packages use the development version `0.0.0-local`. Pack both directories with npm and install both tarballs together in a fresh project to test without Bun.

GitHub Actions builds and checks the packed launcher on Linux x64 (glibc), macOS x64 and arm64, and Windows x64. Each launcher pins all four optional platform packages to the same version.

Only a published stable GitHub Release tagged `vX.Y.Z` enters the npm job. Before the first release, secure the GitHub `npm` environment with reviewer approval, establish ownership of `ultrastar` and the four platform names, and configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each package with the public repository, `build.yml` and environment `npm`. The job publishes with provenance and verifies the registry integrity of each platform tarball before publishing the launcher.
