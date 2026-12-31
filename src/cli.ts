import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import type { Application } from "./app.ts";
import { type ConfirmOverwrite, defaults, InvalidSetting, type Settings } from "./library.ts";
import { progressText } from "./progress.ts";

export const help = `UltraStar CLI

  ultrastar                                      Open the terminal UI
  ultrastar search [--artist NAME] [--title NAME] [--page N]
  ultrastar download ID... [--resolution HEIGHT] [--save-dir DIR] [--template PATTERN]
  ultrastar config [list | get KEY | set KEY VALUE | reset [KEY]]
  ultrastar recent                               Show the last 15 packages

Keys: saveDir, template, resolution (480/720/1080/1440/2160), concurrency.
Templates support {{artist}}, {{title}} and {{usdbId}}.
Use --json with any command. Use only material you have permission to download.`;

function positive(value: string | undefined) {
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    throw new InvalidSetting("Expected a positive integer.");
  return Number(value);
}

function resolution(value: string | undefined) {
  return value?.toLowerCase() === "4k" ? 2160 : positive(value?.replace(/p$/i, ""));
}

function config(app: Application, args: string[]) {
  const [action = "list", key, value] = args;
  if (action === "list" && args.length <= 1) return app.settings();
  if (action === "reset" && args.length === 1) return app.update(defaults);
  if (key !== "saveDir" && key !== "template" && key !== "resolution" && key !== "concurrency")
    throw new InvalidSetting("Choose saveDir, template, resolution or concurrency.");
  if (action === "get" && args.length === 2) return app.settings()[key];
  if (action === "reset" && args.length === 2) return app.update({ [key]: defaults[key] });
  if (action === "set" && args.length === 3)
    return app.update({
      [key]:
        key === "resolution" ? resolution(value) : key === "concurrency" ? positive(value) : value,
    });
  throw new InvalidSetting("Invalid config arguments. See ultrastar --help.");
}

async function confirmOverwrite(path: string, signal: AbortSignal) {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  prompt.on("SIGINT", () => process.emit("SIGINT"));
  try {
    const answer = await prompt.question(
      `Warning! Replace song files in ${path}? Press Enter to overwrite, or type n to skip. `,
      { signal },
    );
    return answer === "";
  } finally {
    prompt.close();
  }
}

type IO = { out: (s: string) => void; err: (s: string) => void; confirm?: ConfirmOverwrite };

export async function cli(
  app: Application,
  argv: string[],
  signal: AbortSignal,
  io: IO = {
    confirm: process.stdin.isTTY && process.stderr.isTTY ? confirmOverwrite : undefined,
    out: (s: string) => console.log(s),
    err: (s: string) => console.error(s),
  },
) {
  try {
    const [command, ...args] = argv;
    const options = { json: { type: "boolean" } } as const;
    const string = { type: "string" } as const;
    function print(json: boolean | undefined, data: unknown, readable: string) {
      io.out(json ? JSON.stringify({ version: 1, data }) : readable);
    }
    if (command === "config") {
      const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
      const result = config(app, positionals);
      print(
        values.json,
        result,
        typeof result !== "object"
          ? String(result)
          : Object.entries(result)
              .map(([k, v]) => `${k} = ${v}`)
              .join("\n"),
      );
    } else if (command === "recent") {
      const { values } = parseArgs({ args, options });
      const rows = app.recent();
      print(values.json, rows, rows.map((row) => row.path).join("\n") || "No recent packages.");
    } else if (command === "search") {
      const { values } = parseArgs({
        args,
        options: { ...options, artist: string, title: string, page: string },
      });
      const result = await app.search(
        { artist: values.artist, title: values.title, page: positive(values.page ?? "1") },
        signal,
      );
      const lines = result.songs.map(
        (s) => `${s.usdbId}\t${s.artist} - ${s.title}  [${s.languages.join(", ")}]`,
      );
      print(
        values.json,
        result,
        lines.length
          ? [...lines, `Page ${result.page} of ${result.totalPages}`].join("\n")
          : "No results.",
      );
    } else if (command === "download") {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...options, "save-dir": string, template: string, resolution: string },
      });
      if (!positionals.length) throw new InvalidSetting("Supply at least one USDB ID.");
      const ids = [...new Set(positionals.map(positive))];
      const overrides: Partial<Settings> = {};
      if (values["save-dir"] !== undefined) overrides.saveDir = values["save-dir"];
      if (values.template !== undefined) overrides.template = values.template;
      if (values.resolution !== undefined) overrides.resolution = resolution(values.resolution);
      app.settings(overrides);
      let prompt = Promise.resolve();
      const confirm = io.confirm;
      const ask: ConfirmOverwrite | undefined =
        values.json || !confirm
          ? undefined
          : (path, signal) => {
              const answer = prompt.then(() => {
                signal.throwIfAborted();
                return confirm(path, signal);
              });
              prompt = answer.then(
                () => {},
                () => {},
              );
              return answer;
            };
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const path = await app.download(
              id,
              overrides,
              signal,
              (progress) => io.err(`#${id}  ${progressText(progress)}`),
              ask,
            );
            return { id, path };
          } catch (error) {
            const message = error instanceof Error ? error.message : "Download failed.";
            if (!signal.aborted) io.err(`#${id}  ${message}`);
            return { id, error: message };
          }
        }),
      );
      if (signal.aborted) return 130;
      const first = results[0];
      if (results.length === 1 && first?.path) print(values.json, { path: first.path }, first.path);
      else if (results.length > 1)
        print(
          values.json,
          results,
          results
            .map((item) => item.path)
            .filter(Boolean)
            .join("\n"),
        );
      if (results.some((item) => item.error)) return 1;
    } else {
      throw new InvalidSetting("Invalid command or arguments. See ultrastar --help.");
    }
    return 0;
  } catch (error) {
    if (signal.aborted) return 130;
    io.err(error instanceof Error ? error.message : "Command failed.");
    return error instanceof InvalidSetting ||
      (error as NodeJS.ErrnoException)?.code?.startsWith("ERR_PARSE_ARGS")
      ? 2
      : 1;
  }
}
