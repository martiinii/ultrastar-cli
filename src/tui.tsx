import { createCliRenderer } from "@opentui/core";
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useEffect, useState } from "react";
import type { Application } from "./app.ts";
import { resolutions } from "./library.ts";
import { missingTools } from "./media.ts";
import { progressText } from "./progress.ts";
import { palette as c, Tasks, Transfers, useTransfers } from "./transfers.tsx";
import type { Page } from "./usdb.ts";

type Screen = "search" | "results" | "settings" | "queue";
const hints = {
  search: "Enter Search    Tab Next    F2 Settings    F3 Queue    Esc Quit",
  results: "↑↓ Select   ←→ Page   Enter Download   R Refresh   F3 Queue   Esc Edit",
  settings: "Tab Next    ←→ Adjust    Enter Save    Esc Discard",
  queue: "↑↓ Select    X Cancel    R Retry    Esc Back",
};

export function App({ app, tasks }: { app: Application; tasks: Tasks }) {
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();
  const [screen, setScreen] = useState<Screen>("search");
  const [back, setBack] = useState<"search" | "results">("search");
  const [field, setField] = useState(0);
  const [query, setQuery] = useState({ artist: "", title: "" });
  const [settings, setSettings] = useState(app.settings);
  const [page, setPage] = useState<Page>();
  const [index, setIndex] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [status, setStatus] = useState("");
  const [login, setLogin] = useState("Signing in…");
  const [missing] = useState(missingTools);
  const [stopSearch, setStopSearch] = useState<() => void>();
  const [quitting, setQuitting] = useState(false);
  const { items, start, question, recent, refresh } = useTransfers(app, tasks, setStatus);
  const active = items.filter((item) => item.state === "active");
  const queued = active.filter((item) => item.progress.label === "Queued").length;
  const selected = page?.songs[index];
  const wide = width >= 100 && screen !== "queue";
  const aside = Math.min(56, Math.floor(width * 0.4));
  const dock = !wide && screen !== "queue" && items.length > 0 && height >= 19;
  const rows = Math.max(2, height - 8 - (dock ? 5 : 0) - (question ? 2 : 0));
  const visible = Math.max(1, rows - 2);
  const first = Math.max(0, index - visible + 1);
  const blocked = !!question || quitting || !!stopSearch;

  useEffect(
    () =>
      tasks.start(async (signal) => {
        try {
          await app.login(signal);
          setLogin("Signed in");
        } catch (error) {
          setLogin("Offline");
          setStatus(error instanceof Error ? error.message : "Sign-in failed. Search to retry.");
        }
      }),
    [app, tasks],
  );

  function show(next: Screen) {
    setStatus("");
    setField(0);
    setScreen(next);
  }
  function search(number: number) {
    setStatus("Searching USDB…");
    const stop = tasks.start(async (signal) => {
      try {
        const result = await app.search({ ...query, page: number }, signal);
        setLogin("Signed in");
        setPage(result);
        setIndex(0);
        show("results");
      } catch (error) {
        setStatus(
          signal.aborted
            ? "Search cancelled"
            : error instanceof Error
              ? error.message
              : "Search failed.",
        );
      } finally {
        setStopSearch(undefined);
      }
    });
    setStopSearch(() => stop);
  }

  useKeyboard((key) => {
    const name = key.name;
    if (name === "return" && key.repeated) return;
    if (question) {
      if (name === "escape" || name === "return") question.answer(name === "return");
      return;
    }
    if (quitting) {
      if (name === "return") renderer.destroy();
      if (name === "escape") setQuitting(false);
      return;
    }
    if (stopSearch) {
      if (name === "escape") stopSearch();
      return;
    }
    if (name === "escape") {
      if (screen === "search") {
        if (active.length) setQuitting(true);
        else renderer.destroy();
      } else {
        if (screen === "settings") setSettings(app.settings());
        show(screen === "results" ? "search" : back);
      }
      return;
    }
    if (screen === "settings") {
      const step = name === "left" ? -1 : name === "right" ? 1 : 0;
      if (name === "tab") setField((field + (key.shift ? 3 : 1)) % 4);
      if (step && field === 2) {
        const i = (resolutions as readonly number[]).indexOf(settings.resolution);
        setSettings({ ...settings, resolution: resolutions[i + step] ?? settings.resolution });
      }
      if (step && field === 3)
        setSettings({ ...settings, concurrency: Math.max(1, settings.concurrency + step) });
      if (name === "return") {
        try {
          setSettings(app.update(settings));
          refresh();
          show(back);
          setStatus("Settings saved.");
        } catch (error) {
          setStatus(error instanceof Error ? error.message : "Cannot save settings.");
        }
      }
    } else if (screen === "queue") {
      const item = items[cursor];
      if (name === "up" && cursor > 0) setCursor(cursor - 1);
      if (name === "down" && cursor + 1 < items.length) setCursor(cursor + 1);
      if (name === "x" && item?.state === "active") item.cancel();
      if (name === "r" && item && item.state !== "active") {
        start(item.song);
        setCursor(items.length - 1);
      }
      if (name === "f3") show(back);
    } else if (name === "f2" || name === "f3") {
      setBack(screen);
      setSettings(app.settings());
      setCursor(
        Math.max(
          0,
          items.findIndex((item) => item.state === "active"),
        ),
      );
      show(name === "f2" ? "settings" : "queue");
    } else if (screen === "search") {
      if (name === "tab") setField(1 - field);
      if (name === "return") search(1);
    } else if (page) {
      if (name === "r") search(page.page);
      if (name === "e") show("search");
      if (name === "up" && index > 0) setIndex(index - 1);
      if (name === "down" && index + 1 < page.songs.length) setIndex(index + 1);
      if (name === "left" && page.page > 1) search(page.page - 1);
      if (name === "right" && page.page < page.totalPages) search(page.page + 1);
      if (name === "return" && selected) start(selected);
    }
  });

  function input(label: string, n: number, value: string, onInput: (v: string) => void) {
    const focused = field === n && !blocked;
    return (
      <box flexDirection="row" height={1}>
        <text width={14} fg={focused ? c.mint : c.muted}>
          {focused ? "› " : "  "}
          {label}
        </text>
        <input
          focused={focused}
          flexGrow={1}
          placeholder={
            label === "Artist" ? "Any artist" : label === "Title" ? "Any title" : undefined
          }
          value={value}
          onInput={onInput}
          backgroundColor={c.bg}
          focusedBackgroundColor={c.selection}
          textColor={c.ink}
        />
      </box>
    );
  }
  const title = {
    search: "Search USDB",
    settings: "Library settings",
    queue: "Download queue",
    results: `Results   ·   ${page?.songs.length ? `Page ${page.page} / ${page.totalPages}` : "No matches"}`,
  }[screen];
  let detail = `Library   ${settings.saveDir}`;
  if (!wide && !dock && active[0]) detail = progressText(active[0].progress);
  if (screen === "queue") detail = items[cursor]?.progress.label ?? "Queue empty";
  if (missing.length) detail = `Missing tools: ${missing.join(", ")}`;
  const queueTitle = `${active.length - queued} active  ·  ${queued} queued`;
  const warning = question || quitting;
  return (
    <box width="100%" height="100%" backgroundColor={c.bg} paddingX={1}>
      <box flexDirection="row" height={2} alignItems="center" justifyContent="space-between">
        <text fg={c.mint}>
          <b>♫ UltraStar CLI</b> <span fg={login === "Offline" ? c.red : c.muted}>● {login}</span>
        </text>
        <text fg={c.muted}>
          {width >= 75 && `${settings.resolution}p   ·   `}
          {queueTitle}
        </text>
      </box>
      <box flexGrow={1} flexDirection="row" gap={1} minHeight={0}>
        <box
          flexGrow={1}
          flexBasis={0}
          border
          borderStyle="rounded"
          borderColor={c.mint}
          title={` ${title} `}
          titleColor={c.mint}
          backgroundColor={c.surface}
          paddingX={1}
          overflow="hidden"
        >
          {screen === "search" && (
            <box gap={1} paddingTop={1}>
              {input("Artist", 0, query.artist, (artist) => setQuery({ ...query, artist }))}
              {input("Title", 1, query.title, (title) => setQuery({ ...query, title }))}
              <text fg={c.muted}>Leave both blank to browse recent changes.</text>
              {recent.length > 0 && (
                <box>
                  <text fg={c.violet}>
                    <b>Recently saved</b>
                  </text>
                  {recent.slice(0, Math.max(0, rows - 8)).map((row) => (
                    <text key={row.path} fg={c.ink} truncate>
                      ✓ {row.artist} — {row.title}
                    </text>
                  ))}
                </box>
              )}
            </box>
          )}
          {screen === "settings" && (
            <box gap={1} paddingTop={1}>
              {input("Save folder", 0, settings.saveDir, (saveDir) =>
                setSettings({ ...settings, saveDir }),
              )}
              {input("Template", 1, settings.template, (template) =>
                setSettings({ ...settings, template }),
              )}
              <text fg={field === 2 ? c.mint : c.muted}>
                {field === 2 ? "› " : "  "}Resolution ‹ {settings.resolution}p
                {settings.resolution === 2160 ? " · 4K" : ""} ›
              </text>
              <text fg={field === 3 ? c.mint : c.muted}>
                {field === 3 ? "› " : "  "}Concurrent ‹ {settings.concurrency} downloads ›
              </text>
              <text fg={c.muted}>{"Folders use / and {{artist}}, {{title}}, {{usdbId}}."}</text>
            </box>
          )}
          {screen === "results" && page && (
            <box>
              {!page.songs.length && (
                <text fg={c.muted}>No results. Press Esc to edit your search.</text>
              )}
              {page.songs.slice(first, first + visible).map((song, i) => {
                const focus = first + i === index;
                const downloading = active.some((item) => item.song.usdbId === song.usdbId);
                return (
                  <box
                    key={song.usdbId}
                    height={1}
                    backgroundColor={focus ? c.selection : undefined}
                  >
                    <text truncate fg={focus ? c.mint : c.ink}>
                      {focus ? "› " : "  "}
                      {downloading ? "↓ " : ""}
                      {song.artist} — {song.title}{" "}
                      <span fg={c.muted}> · {song.languages.join(", ")}</span>
                    </text>
                  </box>
                );
              })}
              {selected && (
                <text fg={c.muted} marginTop={1} truncate>
                  #{selected.usdbId} · {index + 1} of {page.songs.length} · {settings.resolution}p
                </text>
              )}
            </box>
          )}
          {screen === "queue" && (
            <Transfers items={items} rows={rows} width={width - 2} selection={cursor} />
          )}
        </box>
        {wide && (
          <box
            width={aside}
            border
            borderStyle="rounded"
            borderColor={c.edge}
            title=" Downloads   F3 "
            titleColor={c.violet}
            paddingX={1}
            backgroundColor={c.surface}
          >
            <Transfers items={items} rows={rows} width={aside} />
            {items.length === 0 && rows >= 12 && (
              <box marginTop={2} gap={1}>
                <text fg={c.violet}>
                  <b>Download settings</b>
                </text>
                <text fg={c.ink}>
                  MP4 · {settings.resolution}p · {settings.concurrency} at a time
                </text>
                <text fg={c.muted}>F2 Change settings</text>
              </box>
            )}
          </box>
        )}
      </box>
      {dock && (
        <box
          height={5}
          border
          borderStyle="rounded"
          borderColor={c.edge}
          title=" Downloads   F3 "
          titleColor={c.violet}
          paddingX={1}
        >
          <Transfers items={items} rows={3} width={width - 2} />
        </box>
      )}
      {warning ? (
        <box border borderStyle="rounded" borderColor={c.amber} paddingX={1}>
          <text fg={c.amber}>
            <b>{question ? "Song already exists" : "Cancel all downloads and quit?"}</b>
          </text>
          {question && <text fg={c.ink}>{question.path}</text>}
          <text fg={c.amber}>
            {question
              ? "Enter Overwrite song files    Esc Keep original"
              : "Enter Quit    Esc Keep downloading"}
          </text>
        </box>
      ) : (
        <box height={3}>
          <text truncate fg={status || missing.length ? c.amber : c.muted}>
            {status || detail}
          </text>
          <text fg={c.mint}>{stopSearch ? "Esc Cancel search" : hints[screen]}</text>
        </box>
      )}
    </box>
  );
}

export async function interactive(app: Application, signal: AbortSignal) {
  const renderer = await createCliRenderer({ exitOnCtrlC: true });
  const tasks = new Tasks();
  const quit = () => renderer.destroy();
  signal.addEventListener("abort", quit);
  try {
    signal.throwIfAborted();
    createRoot(renderer).render(<App app={app} tasks={tasks} />);
    await renderer.closed;
  } finally {
    signal.removeEventListener("abort", quit);
    renderer.destroy();
    await tasks.close();
  }
}
