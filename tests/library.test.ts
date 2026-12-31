import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defaults, destination, InvalidSetting, writePackage } from "../src/library.ts";
import { openStore } from "../src/store.ts";

const song = { artist: "A.C/D:C", title: "Test?  | title", usdbId: 17 };
const template = "{{artist}}/{{artist}} - {{title}} [{{usdbId}}]";
const roots: string[] = [];
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "ultrastar-"));
  roots.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

test("legacy names and repeated placeholders never turn metadata into directories", () => {
  expect(destination(defaults, song)).toBe(resolve("songs", "AC D C - Test title"));
  expect(destination({ ...defaults, template }, song)).toBe(
    resolve("songs", "AC D C", "AC D C - Test title [17]"),
  );
  expect(() => destination({ ...defaults, template }, { ...song, artist: "../" })).toThrow(
    InvalidSetting,
  );
});

test("invalid settings never replace the last valid configuration", async () => {
  const dir = await tempDir();
  const store = openStore(dir);
  try {
    expect(store.settings()).toEqual(defaults);
    store.update({ template });
    for (const pattern of [
      "",
      "/",
      "../x",
      "x/.",
      "a//b",
      "a/",
      "C:/x",
      "\\\\host",
      "a\\b",
      "NUL",
      "{{other}}",
      "{{title}",
    ]) {
      expect(() => store.update({ template: pattern })).toThrow(InvalidSetting);
    }
    expect(store.settings({ saveDir: "once" })).toEqual({ ...defaults, saveDir: "once", template });
  } finally {
    store.close();
  }
  const reopened = openStore(dir);
  try {
    expect(reopened.settings()).toEqual({ ...defaults, template });
    expect(reopened.update(defaults)).toEqual(defaults);
  } finally {
    reopened.close();
  }
});

test("only complete packages appear, conflicts preserve existing data", async () => {
  const saveDir = await tempDir();
  const settings = { saveDir, template };
  const signal = new AbortController().signal;
  const path = await writePackage(settings, song, signal, async (stage) => {
    await Bun.write(join(stage, "marker"), "original");
    expect(await Bun.file(join(destination(settings, song), "marker")).exists()).toBe(false);
  });
  expect(path).toBe(destination(settings, song));
  await expect(writePackage(settings, song, signal, async () => {})).rejects.toThrow(
    "Already exists",
  );
  expect(await Bun.file(join(path, "marker")).text()).toBe("original");
});

test("failure and late cancellation clean staging directories", async () => {
  const saveDir = await tempDir();
  const controller = new AbortController();
  const save = (work: () => Promise<void>) =>
    writePackage({ ...defaults, saveDir }, song, controller.signal, work);
  await expect(
    save(async () => {
      throw new Error("failed");
    }),
  ).rejects.toThrow("failed");
  await expect(save(async () => controller.abort())).rejects.toThrow();
  expect(await readdir(saveDir)).toEqual([]);
});

test("rejects links to directories outside the library", async () => {
  const saveDir = await tempDir();
  const outside = join(await tempDir(), "outside");
  await mkdir(outside);
  await symlink(outside, join(saveDir, "AC D C"), "junction");
  await expect(
    writePackage({ saveDir, template }, song, new AbortController().signal, async () => {}),
  ).rejects.toThrow();
  expect(await readdir(outside)).toEqual([]);
});

test("failed, cancelled and stale replacements leave the existing package intact", async () => {
  const saveDir = await tempDir();
  const settings = { saveDir, template: "{{usdbId}}" };
  const controller = new AbortController();
  const path = destination(settings, song);
  const file = join(path, "song.txt");
  await mkdir(path);
  await Bun.write(file, "original");
  const replace = (work: () => Promise<void>) =>
    writePackage(settings, song, controller.signal, work, async () => true);
  await expect(
    replace(async () => {
      throw new Error("failed");
    }),
  ).rejects.toThrow("failed");
  expect(await Bun.file(file).text()).toBe("original");
  await expect(
    replace(async () => {
      await Bun.write(file, "edited while downloading");
    }),
  ).rejects.toThrow("Destination changed");
  await expect(replace(async () => controller.abort())).rejects.toThrow();
  expect(await Bun.file(file).text()).toBe("edited while downloading");
  expect(await readdir(saveDir)).toEqual(["17"]);
});

test("a failed file move midway through overwrite rolls back earlier moves", async () => {
  const saveDir = await tempDir();
  const settings = { saveDir, template: "{{usdbId}}" };
  const path = destination(settings, song);
  await mkdir(path);
  const names = ["video.mp4", "cover.jpg", "song.txt"];
  for (const name of names) await Bun.write(join(path, name), "original");
  await expect(
    writePackage(
      settings,
      song,
      new AbortController().signal,
      async (stage) => {
        for (const name of names) await Bun.write(join(stage, name), "replacement");
        // Make the second backup move fail after video.mp4 has been replaced.
        await mkdir(join(stage, "previous-cover.jpg"));
      },
      async () => true,
    ),
  ).rejects.toThrow();
  for (const name of names) expect(await Bun.file(join(path, name)).text()).toBe("original");
  expect(await readdir(saveDir)).toEqual(["17"]);
});
