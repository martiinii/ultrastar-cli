import { expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { createRoot } from "@opentui/react";
import { Tasks } from "../src/transfers.tsx";
import { App } from "../src/tui.tsx";
import { setup } from "./harness.ts";

function frames(ui: Awaited<ReturnType<typeof createTestRenderer>>) {
  return async function see(text: string) {
    try {
      for (let i = 0; i < 80; i++) {
        await Bun.sleep(5);
        await ui.renderOnce();
        const frame = ui.captureCharFrame();
        if (frame.includes(text)) return frame;
      }
      throw new Error(`Missing ${text}`);
    } catch (e) {
      console.log(ui.captureCharFrame());
      throw e;
    }
  };
}

test("search, single Enter, background progress, compact queue and explicit overwrite", async () => {
  const release = Promise.withResolvers<string>();
  const { app, commands, close } = await setup({
    onVideo: async (_cmd, _dir, _signal, line) => {
      line?.("ultrastar|avc|none|345|1000|NA|NA|NA|1048576|42");
      return release.promise;
    },
  });
  const ui = await createTestRenderer({ width: 110, height: 24 });
  const tasks = new Tasks();
  const keys = ui.mockInput;
  const see = frames(ui);
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    keys.pressKey("F2");
    await see("Library settings");
    keys.pressTab();
    await see("› Template");
    keys.pressTab();
    await see("› Resolution");
    keys.pressArrow("right");
    await see("1440p");
    keys.pressArrow("right");
    await see("4K");
    keys.pressEnter();
    expect(await see("Settings saved")).toContain("Any title");
    expect(app.settings().resolution).toBe(2160);
    keys.pressEnter();
    await see("Test: One");
    keys.pressEnter();
    const progress = await see("34%");
    expect(commands[0]).toContain("res:2160,ext");
    expect(progress).toContain("1.0 MiB/s");
    expect(progress).toContain("ETA 0:42");
    ui.resize(80, 24);
    expect(await see("34%")).toContain("Manage");
    keys.pressEnter();
    await see("Download queue");
    keys.pressEscape();
    await see("Results");
    release.resolve("");
    await see("Saved");
    keys.pressEnter();
    await see("Song already exists");
    ui.resize(40, 12);
    keys.pressEnter();
    keys.pressKey("o");
    expect(await see("Ctrl+O Overwrite")).toContain("Esc Keep original");
    ui.resize(80, 24);
    expect(commands).toHaveLength(2);
    keys.pressEscape();
    await see("Kept original");
    expect(commands).toHaveLength(2);
    keys.pressEnter();
    await see("Ctrl+O Overwrite");
    keys.pressKey("o", { ctrl: true });
    await see("Saved");
    expect(commands).toHaveLength(4);
  } finally {
    release.resolve("");
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("filter commands and return from settings without altering either search field", async () => {
  const { app, requests, close } = await setup();
  const ui = await createTestRenderer({ width: 80, height: 24 });
  const tasks = new Tasks();
  const keys = ui.mockInput;
  const see = frames(ui);
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    await keys.typeText("North");
    keys.pressTab();
    await see("› Title");
    await keys.typeText("Home");
    keys.pressKey("k", { ctrl: true });
    await see("Find a command");
    await keys.typeText("settings");
    await see("› Library settings");
    keys.pressEnter();
    await see("› Save folder");
    keys.pressEscape();
    const search = await see("North");
    expect(search).toContain("Home");
    expect(search).not.toContain("{{artist}}");
    keys.pressEnter();
    await see("Test: One");
    const list = requests.find((request) => request.url.includes("link=list"));
    const form = new URLSearchParams(String(list?.init.body));
    expect(form.get("title")).toBe("Home");
    expect(form.get("interpret")).toBe("North");
    ui.resize(40, 12);
    const small = await see("F1  Menu");
    expect(small).toContain("Enter  Download");
    keys.pressKey("i");
    expect(await see("Song details")).toContain("USDB #17");
    keys.pressEscape();
    await see("F1  Menu");
    keys.pressKey("F1");
    await see("Find a command");
    await keys.typeText("queue");
    await see("› Download queue");
    keys.pressEnter();
    await see("No downloads yet");
    keys.pressEscape();
    await see("Results");
  } finally {
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("desktop-style pointer selection, search and sidebar navigation", async () => {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width: 120, height: 32 });
  const tasks = new Tasks();
  const see = frames(ui);
  async function click(text: string) {
    const lines = (await see(text)).split("\n");
    const y = lines.findIndex((line) => line.includes(text));
    const row = lines[y];
    if (!row) throw new Error(text);
    await ui.mockMouse.click(row.indexOf(text) + 1, y);
  }
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    await click("Any title");
    await see("› Title");
    await ui.mockInput.typeText("Sky");
    await click("Search Enter");
    await see("Test: One");
    await click("Downloads");
    await see("No downloads yet");
    ui.mockInput.pressEscape();
    await see("Results");
    await click("Settings");
    await see("› Save folder");
  } finally {
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("compact settings show the template, adjustment keys and a way back", async () => {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width: 40, height: 12 });
  const tasks = new Tasks();
  const see = frames(ui);
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    ui.mockInput.pressKey("F2");
    expect(await see("Library settings")).toContain(app.settings().template);
    ui.mockInput.pressTab();
    expect(await see("› Template")).toContain(app.settings().template);
    ui.mockInput.pressTab();
    const settings = await see("←→  Adjust");
    expect(settings).toContain("Esc  Discard");
    expect(settings).toContain("F1  Menu");
    ui.mockInput.pressArrow("right");
    await see("1440p");
    ui.mockInput.pressEscape();
    await see("Search USDB");
    expect(app.settings().resolution).toBe(1080);
  } finally {
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("read a long error to the last line and return to the search", async () => {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width: 40, height: 12 });
  const tasks = new Tasks();
  const see = frames(ui);
  app.search = async () => {
    throw new Error(
      "Cannot save the package. Check the original folder. " +
        "Very long path/".repeat(12) +
        "last-folder",
    );
  };
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    ui.mockInput.pressEnter();
    await see("F4 Details");
    ui.mockInput.pressKey("F4");
    const start = await see("Message details");
    expect(start).toContain("Cannot save");
    expect(start).not.toContain("last-folder");
    for (let i = 0; i < 10; i++) ui.mockInput.pressArrow("down");
    await see("last-folder");
    ui.mockInput.pressEscape();
    expect(await see("› Artist")).toContain("F4 Details");
  } finally {
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("long overwrite paths scroll without displacing either action", async () => {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width: 40, height: 12 });
  const tasks = new Tasks();
  const see = frames(ui);
  let replaced: boolean | undefined;
  app.download = async (_id, _settings, signal, _report, confirm) => {
    const path = `/music/${"long directory name/".repeat(12)}last-folder`;
    replaced = await confirm?.(path, signal);
    return path;
  };
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    ui.mockInput.pressEnter();
    await see("Test: One");
    ui.mockInput.pressEnter();
    const modal = await see("Ctrl+O Overwrite");
    expect(modal).toContain("Esc Keep original");
    expect(modal).toContain("↑↓ Scroll");
    expect(modal).toContain("/music/");
    for (let i = 0; i < 18; i++) ui.mockInput.pressArrow("down");
    expect(await see("last-folder")).toContain("Ctrl+O Overwrite");
    ui.mockInput.pressEscape();
    await see("Enter  Download");
    expect(replaced).toBe(false);
  } finally {
    await ui.dispose();
    await tasks.close();
    await close();
  }
});

test("the queue only shows recovery instructions for the selected failure", async () => {
  const { app, close } = await setup();
  const ui = await createTestRenderer({ width: 80, height: 24 });
  const tasks = new Tasks();
  const see = frames(ui);
  const keys = ui.mockInput;
  const first = Promise.withResolvers<string>();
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
  app.download = async (id) => (id === 1 ? first.promise : "saved");
  try {
    createRoot(ui.renderer).render(<App app={app} tasks={tasks} />);
    await see("Signed in");
    keys.pressEnter();
    await see("Song 1");
    keys.pressEnter();
    await see("Manage");
    keys.pressArrow("down");
    await see("2 of 2");
    keys.pressEnter();
    await see("✓");
    keys.pressKey("F3");
    await see("Download queue");
    first.reject(new Error(`Cannot save this song. ${"Recovery instructions ".repeat(6)}`));
    expect(await see("F4 Details")).toContain("Cannot save this song.");
    keys.pressArrow("down");
    const healthy = await see("Download again");
    expect(healthy).not.toContain("F4 Details");
  } finally {
    first.resolve("");
    await ui.dispose();
    await tasks.close();
    await close();
  }
});
