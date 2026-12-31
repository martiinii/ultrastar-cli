import { expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { createRoot } from "@opentui/react";
import { Tasks } from "../src/transfers.tsx";
import { App } from "../src/tui.tsx";
import { setup } from "./harness.ts";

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
  async function see(text: string) {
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
  }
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
    await see("Settings saved");
    expect(app.settings().resolution).toBe(2160);
    keys.pressEnter();
    await see("Test: One");
    keys.pressEnter();
    const progress = await see("34%");
    expect(commands[0]).toContain("res:2160,ext");
    expect(progress).toContain("1.0 MiB/s");
    expect(progress).toContain("ETA 0:42");
    ui.resize(80, 24);
    await see("34%");
    keys.pressKey("F3");
    await see("Download queue");
    keys.pressEscape();
    await see("Results");
    release.resolve("");
    await see("Saved");
    keys.pressEnter();
    await see("Song already exists");
    expect(commands).toHaveLength(2);
    keys.pressEscape();
    await see("Kept original");
    expect(commands).toHaveLength(2);
    keys.pressEnter();
    await see("Enter Overwrite");
    keys.pressEnter();
    await see("Saved");
    expect(commands).toHaveLength(4);
  } finally {
    release.resolve("");
    await ui.dispose();
    await tasks.close();
    await close();
  }
});
