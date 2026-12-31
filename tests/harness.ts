import { expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { application } from "../src/app.ts";
import { cli } from "../src/cli.ts";
import type { ConfirmOverwrite } from "../src/library.ts";
import type { RunCommand } from "../src/media.ts";
import { openStore } from "../src/store.ts";
import { createCatalog } from "../src/usdb.ts";

export function signedIn(cookie = "sid=abc") {
  return new Response('Welcome, Please login ... <a href="index.php?link=logout">Logout</a>', {
    headers: { "Set-Cookie": `${cookie}; Path=/; HttpOnly` },
  });
}

export async function setup(
  options: {
    failMedia?: boolean;
    cover?: boolean;
    chart?: string;
    detail?: string;
    searchOutput?: string;
    onVideo?: RunCommand;
    confirm?: ConfirmOverwrite;
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "ultrastar-"));
  const store = openStore(dir);
  async function close() {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
  const saveDir = join(dir, "songs");
  store.update({ saveDir });
  const requests: { url: string; init: RequestInit }[] = [];
  const catalog = createCatalog(
    store,
    async (url, init) => {
      requests.push({ url, init });
      const fixture = (name: string) =>
        new Response(Bun.file(join(import.meta.dir, "fixtures", name)));
      switch (new URL(url).searchParams.get("link")) {
        case "login":
          return signedIn("sid=secret");
        case "list":
          return fixture("search.html");
        case "editsongs":
          return options.chart === undefined ? fixture("chart.html") : new Response(options.chart);
        case "detail":
          return options.detail === undefined
            ? fixture("details.html")
            : new Response(options.detail);
        default:
          return options.cover
            ? new Response(new Uint8Array([255, 216, 255, 217]))
            : new Response("", { status: 404 });
      }
    },
    { USDB_USER: "fixture", USDB_PASS: "private" },
  );
  const commands: string[][] = [];
  const app = application(store, catalog, async (command, stage, signal, line) => {
    commands.push(command);
    if (command.includes("--dump-json")) return options.searchOutput ?? "";
    if (command[0] === "yt-dlp") {
      if (options.onVideo) await options.onVideo(command, stage, signal, line);
      await Bun.write(join(stage, "video.mp4"), "test stub");
      return "";
    }
    expect(command[0]).toBe("ffprobe");
    return JSON.stringify({
      format: { format_name: "mov,mp4" },
      streams: options.failMedia ? [] : [{ codec_type: "video" }, { codec_type: "audio" }],
    });
  });
  const controller = new AbortController();
  async function invoke(...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await cli(app, args, controller.signal, {
      confirm: options.confirm,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  return { invoke, requests, saveDir, controller, app, commands, close };
}
