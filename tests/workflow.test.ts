import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { application } from "../src/app.ts";
import { cli } from "../src/cli.ts";
import { openStore } from "../src/store.ts";
import { createCatalog } from "../src/usdb.ts";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function setup(options: { failMedia?: boolean; cover?: boolean; chart?: string } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "ultrastar-"));
  const store = openStore(dir);
  cleanup.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const saveDir = join(dir, "songs");
  store.update({ saveDir });
  const requests: { url: string; init: RequestInit }[] = [];
  const catalog = createCatalog(
    async (url, init) => {
      requests.push({ url, init });
      const fixture = (name: string) =>
        new Response(Bun.file(join(import.meta.dir, "fixtures", name)));
      switch (new URL(url).searchParams.get("link")) {
        case "login":
          return new Response("", { headers: { "Set-Cookie": "sid=secret; Path=/; HttpOnly" } });
        case "list":
          return fixture("search.html");
        case "editsongs":
          return options.chart === undefined ? fixture("chart.html") : new Response(options.chart);
        case "detail":
          return fixture("details.html");
        default:
          return options.cover
            ? new Response(new Uint8Array([255, 216, 255, 217]))
            : new Response("", { status: 404 });
      }
    },
    async () => ({ user: "fixture", pass: "private" }),
  );
  const app = application(store, catalog, async (command, stage) => {
    if (command[0] === "yt-dlp") {
      expect(command.slice(-2)).toEqual(["--", "https://youtu.be/fixture_123"]);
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
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  return { invoke, requests, saveDir, controller };
}

test("search keeps USDB sort, offsets and languages, strips markup and ignores invalid IDs", async () => {
  const { invoke, requests } = await setup();
  const result = await invoke(
    "search",
    "--artist",
    " AB ",
    "--title",
    "Test",
    "--page",
    "2",
    "--json",
  );
  expect(result.code).toBe(0);
  expect(result.err).toBe("");
  expect(JSON.parse(result.out)).toEqual({
    version: 1,
    data: {
      page: 2,
      totalPages: 2,
      songs: [
        { usdbId: 17, artist: "A & B", title: "Test: One", languages: ["english", "polish"] },
      ],
    },
  });
  const init = requests[1]?.init;
  expect(new Headers(init?.headers).get("Cookie")).toBe("sid=secret");
  expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
    order: "lastchange",
    ud: "desc",
    limit: "20",
    start: "20",
    interpret: "AB",
    title: "Test",
  });
  await invoke("search");
  expect(requests).toHaveLength(3);
  expect(String(requests[2]?.init.body)).toBe("order=lastchange&ud=desc&limit=20&start=0");
});

test("persistent and one-shot settings govern the committed package and history", async () => {
  const { invoke, saveDir } = await setup();
  expect((await invoke("config", "set", "template", "{{title}}")).code).toBe(0);
  const result = await invoke("download", "17", "--template", "{{artist}}/{{usdbId}}", "--json");
  expect(result.code).toBe(0);
  expect(result.err).toContain("Writing");
  const path = join(saveDir, "A & B", "17");
  expect(JSON.parse(result.out)).toEqual({ version: 1, data: { path } });
  expect((await invoke("config", "get", "template")).out).toBe("{{title}}");
  expect((await invoke("recent")).out).toBe(path);
  const text = await Bun.file(join(path, "song.txt")).text();
  expect(text).toContain("#CREATOR:Test: Author\n");
  expect(text).toContain("#MP3:video.mp4\n#VIDEO:video.mp4\n");
  expect(text).not.toContain("#COVER");
  expect(text).not.toContain("#BACKGROUND");
  expect(text).toEndWith("test\nE\n");
});

test("a cover is referenced only when present", async () => {
  const { invoke } = await setup({ cover: true });
  const { code, out } = await invoke("download", "17");
  expect(code).toBe(0);
  expect(await Bun.file(join(out, "song.txt")).text()).toContain("#COVER:cover.jpg");
  expect(await Bun.file(join(out, "cover.jpg")).exists()).toBe(true);
});

test("bad charts and media failures never produce history or partial packages", async () => {
  const missing = await setup({ chart: "<textarea>#ARTIST:Unknown</textarea>" });
  expect((await missing.invoke("download", "17")).code).toBe(1);
  expect(missing.requests).toHaveLength(2);
  const { invoke, saveDir } = await setup({ failMedia: true });
  const result = await invoke("download", "17", "--json");
  expect(result.code).toBe(1);
  expect(result.err).toContain("both audio and video");
  expect(result.out).toBe("");
  expect(await readdir(saveDir)).toEqual([]);
  expect(JSON.parse((await invoke("recent", "--json")).out).data).toEqual([]);
});

test("usage errors and cancellation do not contact USDB", async () => {
  const { invoke, requests, controller } = await setup();
  for (const args of [
    ["search", "--page", "0"],
    ["config", "set", "invalid", "x"],
    ["download", "-1"],
    ["search", "--unknown"],
    ["download", "2", "--template", "../escape"],
  ]) {
    const result = await invoke(...args);
    expect(result.code).toBe(2);
    expect(result.out).toBe("");
  }
  controller.abort();
  expect((await invoke("search")).code).toBe(130);
  expect(requests).toHaveLength(0);
});
