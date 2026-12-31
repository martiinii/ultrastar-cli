import { expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { createRoot } from "@opentui/react";
import { Tasks } from "../src/transfers.tsx";
import { App } from "../src/tui.tsx";
import { setup } from "./harness.ts";

async function desktop(width = 120, height = 32) {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width, height });
  const tasks = new Tasks();
  const mouse = ui.mockMouse;
  async function frame(text = "") {
    for (let i = 0; i < 60; i++) {
      await Bun.sleep(5);
      await ui.renderOnce();
      const f = ui.captureCharFrame();
      if (f.includes(text)) return f;
    }
    throw new Error(`Missing ${text}\n${ui.captureCharFrame()}`);
  }
  async function at(label: string, offset = 0): Promise<[number, number]> {
    const rows = (await frame(label)).split("\n");
    const y = rows.findIndex((row) => row.includes(label));
    const row = rows[y];
    if (!row) throw new Error(label);
    return [row.indexOf(label) + offset, y];
  }
  async function click(label: string, offset = 0) {
    await mouse.click(...(await at(label, offset)), 0, { delayMs: 1 });
  }
  return {
    app,
    ui,
    mouse,
    at,
    frame,
    click,
    async mount() {
      createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
      await frame("Signed in");
    },
    async [Symbol.asyncDispose]() {
      await ui.dispose();
      await tasks.close();
      await close();
    },
  };
}

test("hover is reversible, settings steppers work before focus, navigation protects edits", async () => {
  await using view = await desktop();
  const { app, mouse, at, frame, click, ui } = view;
  await view.mount();
  const point = await at("Settings");
  const background = () =>
    ui
      .captureSpans()
      .lines[point[1]]?.spans.find((span) => span.text.includes("Settings"))
      ?.bg.toInts();
  const initial = background();
  await mouse.moveTo(...point);
  await frame();
  expect(background()).not.toEqual(initial);
  await mouse.moveTo(0, 0);
  await frame();
  expect(background()).toEqual(initial);
  await click("Settings");
  await click("1080p ›", 6);
  await frame("1440p");
  await click("←→  Adjust");
  await frame("‹ 1080p ›");
  await click("4 › downloads", 2);
  await frame("‹ 5 › downloads");
  await click("Downloads");
  await frame("Discard unsaved changes?");
  await click("Esc Go back");
  await frame("› Concurrent");
  await click("Save Enter");
  await frame("Settings saved");
  expect(app.settings().concurrency).toBe(5);
  await click("Library");
  await click("‹ 5 › downloads");
  await frame("‹ 4 › downloads");
  await click("Search");
  await click("D Discard");
  await frame("Find a song");
  expect(app.settings().concurrency).toBe(5);
});

test("wheel, stable double-click targets, paging, details and transfer controls", async () => {
  await using view = await desktop(80, 24);
  const { app, mouse, at, frame, click } = view;
  const downloads: number[] = [];
  app.search = async ({ page = 1 }) => ({
    page,
    totalPages: 2,
    songs: Array.from({ length: 20 }, (_, i) => ({
      usdbId: i + 1,
      artist: "Band",
      title: `Track ${String(i + 1).padStart(2, "0")}`,
      languages: ["english"],
    })),
  });
  app.download = async (id, _settings, signal) => {
    downloads.push(id);
    return new Promise((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  };
  await view.mount();
  await click("Browse Enter");
  const point = await at("Track 02");
  await mouse.scroll(...point, "down");
  expect(await frame("2 of 20")).not.toContain("Track 01");
  await mouse.scroll(...point, "up");
  await frame("Track 01");
  for (let i = 0; i < 5; i++) await mouse.scroll(...point, "down");
  await frame("6 of 20");
  await click("→  Page");
  await frame("Page 2 / 2");
  await click("‹ Page");
  await frame("Page 1 / 2");
  await click("↓  Select");
  await frame("2 of 20");
  await click("I  Details");
  await frame("USDB #2");
  await click("Esc  Back");
  await click("Track 05");
  expect(downloads).toEqual([]);
  await mouse.doubleClick(...(await at("Track 12")));
  await frame("Manage");
  expect(downloads).toEqual([12]);
  await click("Downloads ·");
  await frame("Download queue");
  await click("X  Cancel");
  await frame("Cancelled");
  await click("R  Retry");
  await frame("X  Cancel");
  expect(downloads).toEqual([12, 12]);
  await click("Esc  Back");
  await click("Esc  Edit");
  await click("Esc  Quit");
  await frame("Cancel downloads and quit?");
  await click("Esc Go back");
  await frame("› Artist");
});

test("confirmations require an intentional primary click and block underlying controls", async () => {
  await using view = await desktop();
  const { app, mouse, at, frame, click } = view;
  const choices: boolean[] = [];
  app.download = async (_id, _settings, signal, _report, confirm) => {
    if (confirm) choices.push(await confirm("/music/Band - Song", signal));
    return "path";
  };
  await view.mount();
  await click("Browse Enter");
  await mouse.doubleClick(...(await at("Test: One")));
  await frame("Song already exists");
  const point = await at("Overwrite");
  await mouse.click(...point, 2);
  await mouse.drag(...point, 0, 0);
  await click("Settings");
  expect(await frame()).toContain("Song already exists");
  expect(choices).toEqual([]);
  await click("Keep original");
  await frame("Saved");
  expect(choices).toEqual([false]);
  await click("Enter  Download");
  await click("Overwrite");
  await frame("Saved");
  expect(choices).toEqual([false, true]);
});

test("the palette, back and error details are operable without keys", async () => {
  await using view = await desktop(40, 12);
  const { app, frame, click } = view;
  app.search = async () => {
    throw new Error(`Cannot save. ${"long path/".repeat(17)}last-folder`);
  };
  await view.mount();
  await click("F1  Menu");
  await click("↓  Move");
  await frame("› Download queue");
  await click("Enter  Run");
  await frame("No downloads yet");
  await click("Esc  Back");
  await click("Browse Enter");
  await click("F4 Details");
  expect(await frame("Message details")).not.toContain("last-folder");
  for (let i = 0; i < 5; i++) await click("↓  Scroll");
  await frame("last-folder");
  await click("Esc  Back");
  await frame("› Artist");
});

test("the first click places the caret in a populated field", async () => {
  await using view = await desktop();
  const { ui, click, frame } = view;
  await view.mount();
  await ui.mockInput.typeText("Amber");
  await click("Any title");
  await frame("› Title");
  await click("Amber", 2);
  await frame("› Artist");
  await ui.mockInput.typeText("X");
  await frame("AmXber");
});

test("double-click cannot approve two consecutive overwrite dialogs", async () => {
  await using view = await desktop();
  const { app, mouse, at, click, frame } = view;
  const ready = Promise.withResolvers<void>();
  const answers: boolean[] = [];
  app.search = async () => ({
    page: 1,
    totalPages: 1,
    songs: [1, 2].map((usdbId) => ({
      usdbId,
      title: `Song ${usdbId}`,
      artist: "Example",
      languages: ["english"],
    })),
  });
  app.download = async (id, _settings, signal, _report, confirm) => {
    await ready.promise;
    if (confirm) answers.push(await confirm(`/music/Song ${id}`, signal));
    return "path";
  };
  await view.mount();
  await click("Browse Enter");
  await click("Enter  Download");
  await click("Song 2");
  await click("Enter  Download");
  await frame("Downloads 2");
  ready.resolve();
  await frame("/music/Song 1");
  await mouse.doubleClick(...(await at("Overwrite")));
  expect(await frame("/music/Song 2")).toContain("Ctrl+O Overwrite");
  expect(answers).toEqual([true]);
  await click("Keep original");
  await frame("Saved");
  expect(answers).toEqual([true, false]);
});

test("scrolling a transfer preview opens the chosen job and queue details", async () => {
  await using view = await desktop(80, 24);
  const { app, mouse, at, frame, click } = view;
  app.search = async () => ({
    page: 1,
    totalPages: 1,
    songs: [1, 2, 3].map((usdbId) => ({
      usdbId,
      title: `Track ${usdbId}`,
      artist: "Band",
      languages: ["english"],
    })),
  });
  app.download = async () => "path";
  await view.mount();
  await click("Browse Enter");
  for (const id of [1, 2, 3]) {
    await click(`Track ${id}`);
    await click("Enter  Download");
    await frame(`✓ Band — Track ${id}`);
  }
  await mouse.scroll(...(await at("✓ Band — Track 3")), "up");
  await click("✓ Band — Track 2");
  await mouse.scroll(...(await at("› Band — Track 2")), "up");
  await frame("› Band — Track 1");
  await click("I  Details");
  await frame("USDB #1");
});
