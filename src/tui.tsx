import { createCliRenderer } from "@opentui/core";
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useState } from "react";
import type { Application } from "./app.ts";
import type { Page } from "./usdb.ts";

const accent = "#64e8ca";
const muted = "#a1b3c9";
type Screen = "search" | "settings" | "results" | "confirm";
const hints = {
  search: "Enter Search    Tab Next field    F2 Settings    Esc Quit",
  settings: "Enter Save    Tab Next field    Esc Discard",
  results: "↑↓ Select    ←→ Page    Enter Choose    R Refresh    Esc Edit",
  confirm: "Enter Download    Esc Back",
};

type Job = (signal: AbortSignal) => Promise<void>;
type Work = { run: (job: Job) => Promise<void>; cancel: () => void };

function App({ app, work }: { app: Application; work: Work }) {
  const renderer = useRenderer();
  const { height } = useTerminalDimensions();
  const [screen, setScreen] = useState<Screen>("search");
  const [field, setField] = useState(0);
  const [query, setQuery] = useState({ artist: "", title: "" });
  const [settings, setSettings] = useState(app.settings);
  const [page, setPage] = useState<Page>();
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState(app.recent);
  const selected = page?.songs[index];
  const visible = Math.max(1, height - 12);
  const first = Math.max(0, index - visible + 1);

  function show(next: Screen) {
    setStatus("");
    setField(0);
    setScreen(next);
  }
  async function perform(job: Job) {
    setBusy(true);
    try {
      await work.run(job);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Operation failed.");
    } finally {
      setBusy(false);
    }
  }
  function search(number: number) {
    setStatus("Searching USDB…");
    void perform(async (signal) => {
      const result = await app.search({ ...query, page: number }, signal);
      setPage(result);
      setIndex(0);
      show("results");
    });
  }

  useKeyboard((key) => {
    if (busy) {
      if (key.name === "escape") work.cancel();
      return;
    }
    if (key.name === "escape") {
      if (screen === "search") renderer.destroy();
      else show(screen === "confirm" ? "results" : "search");
    } else if (screen === "results") {
      if (key.name === "r" && page) search(page.page);
      if (key.name === "e") show("search");
      if (key.name === "up" && index > 0) setIndex(index - 1);
      if (key.name === "down" && page && index + 1 < page.songs.length) setIndex(index + 1);
      if (key.name === "left" && page && page.page > 1) search(page.page - 1);
      if (key.name === "right" && page && page.page < page.totalPages) search(page.page + 1);
      if (key.name === "return" && selected) show("confirm");
    } else if (screen === "confirm" && selected) {
      if (key.name === "return")
        void perform(async (signal) => {
          const path = await app.download(selected.usdbId, {}, signal, setStatus);
          setRecent(app.recent());
          show("results");
          setStatus(`Saved to ${path}`);
        });
    } else if (key.name === "tab") {
      setField(1 - field);
    } else if (screen === "search") {
      if (key.name === "return") search(1);
      if (key.name === "f2") {
        setSettings(app.settings());
        show("settings");
      }
    } else if (key.name === "return") {
      try {
        app.update(settings);
        setRecent(app.recent());
        show("search");
        setStatus("Settings saved.");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Cannot save settings.");
      }
    }
  });

  function input(label: string, n: number, value: string, onInput: (s: string) => void) {
    const focused = field === n && !busy;
    return (
      <box flexDirection="row" height={1}>
        <text width={13} fg={focused ? accent : muted}>
          {label}
        </text>
        <input
          flexGrow={1}
          focused={focused}
          value={value}
          onInput={onInput}
          backgroundColor="#233044"
          focusedBackgroundColor="#31455f"
        />
      </box>
    );
  }

  return (
    <box width="100%" height="100%" paddingX={2} paddingY={1} gap={1} backgroundColor="#101824">
      <text fg={accent}>
        <b>UltraStar CLI</b>{" "}
        <span fg={muted}>{screen === "settings" ? "Library settings" : "USDB catalog"}</span>
      </text>
      {screen === "search" && (
        <>
          {input("Artist", 0, query.artist, (artist) => setQuery({ ...query, artist }))}
          {input("Title", 1, query.title, (title) => setQuery({ ...query, title }))}
          <text fg={muted}>Leave both fields empty to browse recent changes.</text>
          {!!recent.length && (
            <box>
              <text fg={accent}>Recently saved</text>
              {recent.slice(0, visible).map((row) => (
                <text key={row.path} truncate>
                  {row.artist} — {row.title}
                </text>
              ))}
            </box>
          )}
        </>
      )}
      {screen === "settings" && (
        <>
          {input("Save folder", 0, settings.saveDir, (saveDir) =>
            setSettings({ ...settings, saveDir }),
          )}
          {input("Template", 1, settings.template, (template) =>
            setSettings({ ...settings, template }),
          )}
          <text fg={muted}>
            {"Use {{artist}}, {{title}} or {{usdbId}}. Separate folders with /."}
          </text>
        </>
      )}
      {screen === "results" && page && (
        <>
          <text fg={muted}>
            {page.songs.length
              ? `Page ${page.page} of ${page.totalPages}`
              : "No results. Press Esc to edit."}
          </text>
          <box>
            {page.songs.slice(first, first + visible).map((song, i) => (
              <text key={song.usdbId} fg={first + i === index ? accent : "#e2e8f0"} truncate>
                {first + i === index ? "› " : "  "}
                {song.artist} — {song.title} · {song.languages.join(", ")}
              </text>
            ))}
          </box>
        </>
      )}
      {screen === "confirm" && selected && (
        <>
          <text>
            {selected.artist} — {selected.title} · #{selected.usdbId}
          </text>
          <text fg={muted}>Download only material you have permission to use.</text>
        </>
      )}
      <box flexGrow={1} />
      {status && <text fg="#ffcf82">{status}</text>}
      <text fg={muted}>{busy ? "Esc Cancel" : hints[screen]}</text>
    </box>
  );
}

export async function interactive(app: Application, signal: AbortSignal) {
  const renderer = await createCliRenderer({ exitOnCtrlC: true });
  let active: AbortController | undefined;
  let pending: Promise<void> | undefined;
  const work: Work = {
    run(job) {
      if (pending) return pending;
      active = new AbortController();
      pending = job(active.signal).finally(() => {
        pending = undefined;
        active = undefined;
      });
      return pending;
    },
    cancel: () => active?.abort(),
  };
  const quit = () => renderer.destroy();
  signal.addEventListener("abort", quit);
  try {
    signal.throwIfAborted();
    createRoot(renderer).render(<App app={app} work={work} />);
    await renderer.closed;
  } finally {
    signal.removeEventListener("abort", quit);
    work.cancel();
    renderer.destroy();
    await pending?.catch(() => {});
  }
}
