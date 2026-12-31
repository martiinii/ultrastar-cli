import { parseArgs } from "node:util";
import type { Application } from "./app.ts";
import { defaults, InvalidSetting, type Settings } from "./library.ts";

export const help = `UltraStar CLI

  ultrastar                                      Open the terminal UI
  ultrastar search [--artist NAME] [--title NAME] [--page N]
  ultrastar download ID [--save-dir DIR] [--template PATTERN]
  ultrastar config [list | get KEY | set KEY VALUE | reset [KEY]]
  ultrastar recent                               Show the last 15 packages

Keys: saveDir, template. Templates support {{artist}}, {{title}} and {{usdbId}}.
Use --json with any command. Use only material you have permission to download.`;

function positive(value: string | undefined) {
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    throw new InvalidSetting("Expected a positive integer.");
  return Number(value);
}

function config(app: Application, args: string[]) {
  const [action = "list", key, value] = args;
  if (action === "list" && args.length <= 1) return app.settings();
  if (action === "reset" && args.length === 1) return app.update(defaults);
  if (key !== "saveDir" && key !== "template")
    throw new InvalidSetting("Choose saveDir or template.");
  if (action === "get" && args.length === 2) return app.settings()[key];
  if (action === "reset" && args.length === 2) return app.update({ [key]: defaults[key] });
  if (action === "set" && args.length === 3) return app.update({ [key]: value });
  throw new InvalidSetting("Invalid config arguments. See ultrastar --help.");
}

export async function cli(
  app: Application,
  argv: string[],
  signal: AbortSignal,
  io = { out: (s: string) => console.log(s), err: (s: string) => console.error(s) },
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
        typeof result === "string"
          ? result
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
        options: { ...options, "save-dir": string, template: string },
      });
      if (positionals.length !== 1) throw new InvalidSetting("Supply one USDB ID.");
      const overrides: Partial<Settings> = {};
      if (values["save-dir"] !== undefined) overrides.saveDir = values["save-dir"];
      if (values.template !== undefined) overrides.template = values.template;
      const path = await app.download(positive(positionals[0]), overrides, signal, io.err);
      print(values.json, { path }, path);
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
