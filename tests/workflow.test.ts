import { afterEach, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { setup as createHarness } from "./harness.ts";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function setup(...args: Parameters<typeof createHarness>) {
  const harness = await createHarness(...args);
  cleanup.push(harness.close);
  return harness;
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

test("uses a linked video first, prefers 1080p and reports stream progress on stderr", async () => {
  const { commands, invoke } = await setup({
    onVideo: async (_cmd, _dir, _signal, line) => {
      line?.("random output");
      line?.("ultrastar|avc|none|600|1000|NA|NA|NA|2097152|62");
      line?.("ultrastar|none|opus|NA|NA|NA|2|8|NA|NA");
      line?.("ultrastar|avc|opus|3|NA|6|NA|NA|NA|NA");
      return "";
    },
  });
  const result = await invoke("download", "17", "--json");
  expect(result.code).toBe(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]?.at(-1)).toBe("https://youtu.be/fixture_123");
  expect(commands[0]).toContain("res:1080,ext");
  expect(commands[0]?.join(" ")).not.toContain("height<=");
  expect(result.err).toContain("Video  60%  2.0 MiB/s  ETA 1:02");
  expect(result.err).toContain("Audio  25%");
  expect(result.err).toContain("Media  50%");
  expect(result.err).not.toContain("NaN");
  expect(JSON.parse(result.out).data.path).toBeTruthy();
});

test("fallback skips broken entries, Shorts and live streams, then takes the first usable match", async () => {
  const { invoke, commands } = await setup({
    detail: "No links",
    searchOutput: [
      "invalid",
      '{"id":"short"}',
      '{"id":"fixture_100","url":"https://www.youtube.com/shorts/fixture_100"}',
      '{"id":"fixture_101","live_status":"is_live"}',
      '{"id":"fixture_102"}',
      '{"id":"fixture_103"}',
    ].join("\n"),
  });
  const result = await invoke("download", "17");
  expect(result.code).toBe(0);
  expect(commands[0]?.at(-1)).toBe("ytsearch5:A & B Test: One");
  expect(commands[0]).toContain("--skip-download");
  expect(commands[1]?.at(-1)).toBe("https://youtu.be/fixture_102");
});

test("no YouTube match leaves no partial output", async () => {
  const { invoke, commands, saveDir } = await setup({ detail: "empty" });
  const result = await invoke("download", "17");
  expect(result.code).toBe(1);
  expect(result.err).toContain("No suitable video");
  expect(commands).toHaveLength(1);
  expect(await readdir(saveDir)).toEqual([]);
});

test("resolution and concurrency are validated, persisted, and resolution can be overridden once", async () => {
  const { invoke, commands, requests } = await setup();
  expect((await invoke("config", "set", "resolution", "4k")).code).toBe(0);
  expect((await invoke("config", "set", "resolution", "9999")).code).toBe(2);
  expect((await invoke("config", "set", "concurrency", "2")).code).toBe(0);
  expect((await invoke("config", "set", "concurrency", "0")).code).toBe(2);
  expect((await invoke("download", "17", "--resolution", "900")).code).toBe(2);
  expect(requests).toHaveLength(0);
  expect((await invoke("download", "17", "--resolution", "720p")).code).toBe(0);
  expect(commands[0]).toContain("res:720,ext");
  expect((await invoke("config", "get", "resolution")).out).toBe("2160");
  expect((await invoke("config", "reset", "resolution")).code).toBe(0);
  expect((await invoke("config", "get", "resolution")).out).toBe("1080");
  expect((await invoke("config", "get", "concurrency")).out).toBe("2");
});

test("batch downloads share one login, deduplicate IDs, respect the configured limit and retain input order", async () => {
  let running = 0,
    peak = 0;
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const { invoke, requests, commands } = await setup({
    onVideo: async () => {
      peak = Math.max(peak, ++running);
      if (running === 2) started.resolve();
      await gate.promise;
      running--;
      return "";
    },
  });
  await invoke("config", "set", "concurrency", "2");
  const pending = invoke("download", "18", "17", "17", "19", "--template", "{{usdbId}}", "--json");
  await started.promise;
  expect(requests.filter((r) => r.url.includes("editsongs"))).toHaveLength(2);
  gate.resolve();
  const result = await pending;
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out).data.map((v: { id: number }) => v.id)).toEqual([18, 17, 19]);
  expect(peak).toBe(2);
  expect(commands).toHaveLength(6);
  expect(requests.filter((r) => r.url.includes("login"))).toHaveLength(1);
});

test("active and waiting jobs cancel independently and the freed slot is reused", async () => {
  const started = Promise.withResolvers<void>();
  let attempts = 0;
  const { app, saveDir, requests } = await setup({
    onVideo: async (_cmd, _dir, signal) => {
      if (attempts++ === 0) {
        started.resolve();
        await new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        );
      }
      return "";
    },
  });
  app.update({ concurrency: 1, template: "{{usdbId}}" });
  const a = new AbortController(),
    b = new AbortController(),
    c = new AbortController();
  const download = (id: number, controller: AbortController) =>
    app.download(id, {}, controller.signal, () => {});
  const first = download(1, a);
  await started.promise;
  const waiting = download(2, b);
  const last = download(3, c);
  await expect(download(3, c)).rejects.toThrow("already queued");
  b.abort();
  await expect(waiting).rejects.toThrow();
  a.abort();
  await expect(first).rejects.toThrow();
  expect(await last).toBe(join(saveDir, "3"));
  expect(await readdir(saveDir)).toEqual(["3"]);
  expect(requests.some((r) => r.url.endsWith("id=2"))).toBe(false);
});

test("only interactive confirmation can replace an existing package and unrelated files survive", async () => {
  let accepted = false;
  const prompts: string[] = [];
  const { invoke, commands } = await setup({
    confirm: async (path) => {
      prompts.push(path);
      return accepted;
    },
  });
  const { out: path } = await invoke("download", "17");
  const media = Bun.file(join(path, "video.mp4"));
  await Bun.write(media, "old media");
  await Bun.write(join(path, "notes.md"), "keep me");
  await Bun.write(join(path, "cover.jpg"), "stale");
  expect((await invoke("download", "17", "--json")).code).toBe(1);
  expect(prompts).toBeEmpty();
  expect((await invoke("download", "17")).code).toBe(1);
  expect(prompts).toEqual([path]);
  expect(commands).toHaveLength(2);
  expect(await media.text()).toBe("old media");
  accepted = true;
  expect((await invoke("download", "17")).code).toBe(0);
  expect(await Bun.file(join(path, "video.mp4")).text()).toBe("test stub");
  expect(await Bun.file(join(path, "notes.md")).text()).toBe("keep me");
  expect(await Bun.file(join(path, "cover.jpg")).exists()).toBe(false);
});
