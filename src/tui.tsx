import { createCliRenderer, type MouseEvent } from "@opentui/core";
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import type { Application } from "./app.ts";
import { Composer, Field, Recent, Results, type SavedSong } from "./catalog.tsx";
import { resolutions, type Song } from "./library.ts";
import { missingTools } from "./media.ts";
import { Button, PointerDisabled } from "./pointer.tsx";
import { progressText } from "./progress.ts";
import { theme as c } from "./theme.ts";
import { Tasks, Transfers, useTransfers } from "./transfers.tsx";
import type { Page } from "./usdb.ts";
import {
  type Command,
  CommandPalette,
  Confirmation,
  MessageDetails,
  type Screen,
  Shortcuts,
  Sidebar,
} from "./workspace.tsx";

const keyNames: Record<string, string> = {
  return: "Enter",
  left: "←",
  right: "→",
  up: "↑",
  down: "↓",
  tab: "Tab",
  escape: "Esc",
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
  const [palette, setPalette] = useState(false);
  const [message, setMessage] = useState<{ title: string; text: string }>();
  const [discard, setDiscard] = useState<{ next: Screen; transfer?: number }>();
  const lastConfirmation = useRef<{ time: number; x: number; y: number } | undefined>(undefined);
  const [quitting, setQuitting] = useState(false);
  const { items, start, question, recent, refresh } = useTransfers(app, tasks, setStatus);
  const active = items.filter((item) => item.state === "active");
  const queued = active.filter((item) => item.progress.label === "Queued").length;
  const selected = page?.songs[index];
  const aside =
    width >= 100 && height >= 19 ? Math.min(42, Math.max(38, Math.floor(width * 0.3))) : 0;
  const dock = !aside && screen !== "queue" && items.length > 0 && height >= 18;
  const padding = width < 60 ? 1 : 3;
  const mainWidth = Math.max(1, width - aside - padding * 2);

  const modal = !!question || quitting || !!discard || palette || !!message;
  const blocked = modal || !!stopSearch;
  const position = Math.min(cursor, Math.max(0, items.length - 1));
  const job = items[position];
  const selectedJob = items.findIndex(
    (item) => item.state === "active" && item.song.usdbId === selected?.usdbId,
  );
  const queryText = [query.artist.trim(), query.title.trim()].filter(Boolean).join(" — ");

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

  function navigate(next: Screen, transfer?: number, confirmed = false) {
    if (stopSearch || screen === next) return;
    if (screen === "settings") {
      const saved = app.settings();
      if (
        !confirmed &&
        (saved.saveDir !== settings.saveDir ||
          saved.template !== settings.template ||
          saved.concurrency !== settings.concurrency ||
          saved.resolution !== settings.resolution)
      ) {
        setDiscard({ next, transfer });
        return;
      }
      setSettings(saved);
    }
    if (screen === "search" || screen === "results") setBack(screen);
    if (next === "settings") setSettings(app.settings());
    if (next === "queue")
      setCursor(
        transfer ??
          Math.max(
            0,
            items.findIndex((item) => item.state === "active"),
          ),
      );
    show(next);
  }

  function openTransfer(index: number) {
    navigate("queue", index);
  }

  function activate(song: Song) {
    const job = items.findIndex(
      (item) => item.state === "active" && item.song.usdbId === song.usdbId,
    );
    if (job < 0) start(song);
    else openTransfer(job);
  }

  function openRecent(song: SavedSong) {
    setMessage({
      title: "Recently saved",
      text: [song.artist, song.title, "", song.path].join("\n"),
    });
  }

  function answerByMouse(confirmed: boolean, { x, y }: MouseEvent) {
    // A queued confirmation can replace the last one under a stationary mouse.
    const now = performance.now();
    const prev = lastConfirmation.current;
    const repeat = prev && now - prev.time <= 400 && prev.y === y && Math.abs(prev.x - x) <= 1;
    lastConfirmation.current = { time: now, x, y };
    if (!confirmed || !repeat) answer(confirmed);
  }

  function answer(confirmed: boolean) {
    if (question) question.answer(confirmed);
    else if (discard) {
      if (confirmed) navigate(discard.next, discard.transfer, true);
      setDiscard(undefined);
    } else if (quitting) {
      if (confirmed) renderer.destroy();
      else setQuitting(false);
    }
  }

  function goBack() {
    if (screen === "search") {
      if (active.length) setQuitting(true);
      else renderer.destroy();
    } else {
      if (screen === "settings") setSettings(app.settings());
      show(screen === "results" ? "search" : back);
    }
  }

  function save() {
    try {
      setSettings(app.update(settings));
      refresh();
      show(back);
      setStatus("Settings saved.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Cannot save settings.");
    }
  }

  const notice =
    (screen === "queue" ? (job?.state === "error" ? job.progress.label : "") : status) ||
    (missing.length ? `Missing tools: ${missing.join(", ")}` : "");
  const hasDetails = !stopSearch && (notice.includes("\n") || Bun.stringWidth(notice) > mainWidth);
  const retryLabel = job?.state === "done" ? "Download again" : "Retry";
  const commands: Command[] = [];
  function command(key: string, label: string, run: () => void) {
    commands.push({ key, label, run });
  }
  if (screen === "settings") {
    command("Enter", "Save settings", save);
    command("Esc", "Discard changes", goBack);
  } else {
    if (screen === "search") {
      command("Enter", queryText ? "Search USDB" : "Browse recent changes", () => search(1));
      if (queryText)
        command("", "Clear search", () => {
          setQuery({ artist: "", title: "" });
          setField(0);
        });
    } else if (screen === "results" && page) {
      if (selected) {
        command("Enter", selectedJob >= 0 ? "Manage download" : "Download song", () =>
          activate(selected),
        );
        command("I", "Song details", () =>
          setMessage({
            title: "Song details",
            text: [
              selected.artist,
              selected.title,
              "",
              selected.languages.join(", "),
              `USDB #${selected.usdbId}`,
            ].join("\n"),
          }),
        );
      }
      command("Esc", "Edit search", goBack);
      command("R", "Refresh results", () => search(page.page));
      if (page.page > 1) command("←", "Previous page", () => search(page.page - 1));
      if (page.page < page.totalPages) command("→", "Next page", () => search(page.page + 1));
    } else if (screen === "queue") {
      command("Esc", "Back to catalog", goBack);
      if (job)
        command("I", "Download details", () =>
          setMessage({
            title: "Download details",
            text: [
              job.song.artist,
              job.song.title,
              `USDB #${job.song.usdbId}`,
              "",
              progressText(job.progress),
            ].join("\n"),
          }),
        );
      if (job?.state === "active") command("X", "Cancel download", job.cancel);
      else if (job)
        command("R", job.state === "done" ? "Download again" : "Retry download", () => {
          start(job.song);
          setCursor(items.length - 1);
        });
    }
    if (recent.length)
      command("", "Recently saved", () =>
        setMessage({
          title: "Recently saved",
          text: recent.map((song) => [song.artist, song.title, song.path].join("\n")).join("\n\n"),
        }),
      );
    if (screen !== "queue") command("F3", "Download queue", () => navigate("queue"));
    command("F2", "Library settings", () => navigate("settings"));
  }

  if (hasDetails)
    command("F4", "Show message details", () =>
      setMessage({ title: "Message details", text: notice }),
    );

  function canAdjust(n: number, step: number) {
    if (n === 2)
      return step < 0
        ? settings.resolution !== resolutions[0]
        : settings.resolution !== resolutions.at(-1);
    return n === 3 && (step > 0 || settings.concurrency > 1);
  }
  function canMove(key: string) {
    if (key === "↑") return (screen === "queue" ? position : index) > 0;
    if (key === "↓")
      return screen === "queue"
        ? position + 1 < items.length
        : index + 1 < (page?.songs.length ?? 0);
    if (screen === "settings") return canAdjust(field, key === "←" ? -1 : 1);
    return commands.some((cmd) => cmd.key === key);
  }
  function adjust(n: number, step: number) {
    setField(n);
    setSettings((prev) => {
      if (n === 2) {
        const i = (resolutions as readonly number[]).indexOf(prev.resolution);
        return { ...prev, resolution: resolutions[i + step] ?? prev.resolution };
      }
      return { ...prev, concurrency: Math.max(1, prev.concurrency + step) };
    });
  }

  function run(key: string, shift = false) {
    if (stopSearch) {
      if (key === "Esc") stopSearch();
      return;
    }
    if (key === "F1") return setPalette(true);
    if (key === "Esc" || (screen === "queue" && key === "F3")) return goBack();
    const action = commands.find((cmd) => cmd.key && cmd.key === key);
    if (action) return action.run();
    if (screen === "settings") {
      if (key === "Tab") setField((field + (shift ? 3 : 1)) % 4);
      if (field >= 2 && (key === "←" || key === "→")) adjust(field, key === "←" ? -1 : 1);
    } else if (screen === "search") {
      if (key === "Tab") setField(1 - field);
    } else if (screen === "queue") {
      if (key === "↑" && position > 0) setCursor(position - 1);
      if (key === "↓" && position + 1 < items.length) setCursor(position + 1);
    } else if (page) {
      if (key === "E") show("search");
      if (key === "↑" && index > 0) setIndex(index - 1);
      if (key === "↓" && index + 1 < page.songs.length) setIndex(index + 1);
    }
  }

  useKeyboard((key) => {
    const name = key.name;
    if (key.repeated && ["return", "o", "q", "d", "f1", "k"].includes(name)) return;
    if (question || discard || quitting) {
      if (name === "escape") answer(false);
      else if (
        question
          ? name === "o" && key.ctrl
          : name === (discard ? "d" : "q") && !key.ctrl && !key.meta
      )
        answer(true);
      return;
    }
    if (message) {
      if (name === "escape" || name === "f4") setMessage(undefined);
      return;
    }
    if (palette) return;
    if (key.ctrl && name === "k") {
      key.preventDefault();
      return run("F1");
    }
    if (!key.ctrl && !key.meta) run(keyNames[name] ?? name.toUpperCase(), key.shift);
  });

  const narrow = mainWidth < 46;
  function fieldProps(n: number) {
    return {
      narrow,
      previous: canAdjust(n, -1) ? () => adjust(n, -1) : undefined,
      next: canAdjust(n, 1) ? () => adjust(n, 1) : undefined,
      focused: field === n && !blocked,
      onSelect: () => {
        if (!blocked) setField(n);
      },
    };
  }
  const title = {
    search: "Search USDB",
    settings: "Library settings",
    queue: "Download queue",
    results: "Results",
  }[screen];
  const queueTitle = `${active.length - queued} active · ${queued} queued`;
  const detail =
    screen === "results"
      ? queryText || (mainWidth < 45 ? "" : "Recent changes")
      : screen === "queue"
        ? queueTitle
        : "";
  const menu = aside ? "" : mainWidth < 70 ? "F1 Menu" : "F1 Commands";
  const shortcuts = {
    search: ["Tab Next", "Esc Quit", menu],
    settings: [
      field >= 2 ? "←→ Adjust" : "Tab Next",
      "Esc Discard",
      menu,
      field >= 2 ? "Tab Next" : "",
    ],
    queue: [
      job?.state === "active" ? "X Cancel" : job ? `R ${retryLabel}` : "",
      "Esc Back",
      menu,
      job ? "↑↓ Select" : "",
      job ? "I Details" : "",
    ],
    results: [
      selected ? (selectedJob >= 0 ? "Enter Manage  " : "Enter Download") : "",
      "Esc Edit",
      menu,
      selected ? "↑↓ Select" : "",
      page && page.totalPages > 1 ? "←→ Page" : "",
      selected ? "I Details" : "",
      "R Refresh",
    ],
  };
  const hints = stopSearch ? ["Esc Cancel search"] : shortcuts[screen];
  if (!aside && !stopSearch && (screen === "results" || screen === "search"))
    hints.push("F3 Queue", "F2 Settings");
  const summary = notice.split(/(?<=[.!?])\s|\n/, 1)[0] ?? "";
  const footer = hasDetails
    ? summary && Bun.stringWidth(summary) <= mainWidth - 13
      ? summary
      : "View full message"
    : notice ||
      (!aside && !dock && screen !== "queue" && active[0] ? progressText(active[0].progress) : "");
  const extraHint = screen === "results" && height < 18 && !!footer;
  const rows = Math.max(1, height - (height >= 18 ? 7 : 4) - (dock ? 4 : 0) - (extraHint ? 1 : 0));
  const compact = rows < (screen === "settings" ? 15 : 10) || narrow;
  return (
    <box width="100%" height="100%" backgroundColor={c.canvas} flexDirection="row">
      <PointerDisabled.Provider value={blocked}>
        {!!aside && (
          <Sidebar
            {...{
              screen,
              back,
              items,
              recent,
              settings,
              height,
              navigate,
              openRecent,
              openTransfer,
              openCommands: () => {
                if (!blocked) setPalette(true);
              },
            }}
            width={aside}
          />
        )}
        <box flexGrow={1} flexBasis={0} paddingX={padding}>
          <box flexDirection="row" height={height >= 18 ? 3 : 2} alignItems="center" gap={2}>
            <text fg={c.text} flexGrow={1} flexBasis={0} wrapMode="none" truncate>
              {!aside && width >= 70 && <span fg={c.muted}>UltraStar / </span>}
              <b>{title}</b>
              {detail && <span fg={c.muted}> · {detail}</span>}
            </text>
            {screen === "results" && page && page.totalPages > 0 && (
              <box flexDirection="row">
                <Button
                  fg={page.page > 1 ? c.text : c.secondary}
                  onPress={page.page > 1 ? () => run("←") : undefined}
                >
                  ‹{" "}
                </Button>
                <text fg={c.muted}>
                  Page {page.page} / {page.totalPages}
                </text>
                <Button
                  fg={page.page < page.totalPages ? c.text : c.secondary}
                  onPress={page.page < page.totalPages ? () => run("→") : undefined}
                >
                  {" "}
                  ›
                </Button>
              </box>
            )}
            {(width >= 60 || screen === "search") && (
              <text fg={c.muted}>
                <span
                  fg={login === "Offline" ? c.error : login === "Signed in" ? c.success : c.warning}
                >
                  ●{" "}
                </span>
                {login}
              </text>
            )}
          </box>
          <box height={rows} overflow="hidden">
            {(screen === "search" || screen === "settings") && (
              <box flexGrow={1} justifyContent="center" alignItems="center" gap={1}>
                {screen === "search" ? (
                  <Composer
                    key={screen}
                    onSubmit={() => search(1)}
                    disabled={blocked}
                    title="Find a song"
                    compact={compact}
                    hint={
                      mainWidth >= 56
                        ? "Leave both blank for recent changes"
                        : mainWidth < 45
                          ? "Recent changes"
                          : "Blank for recent changes"
                    }
                    action={queryText ? "Search" : "Browse"}
                  >
                    <Field
                      label="Artist"
                      {...fieldProps(0)}
                      value={query.artist}
                      placeholder="Any artist"
                      onInput={(artist) => setQuery({ ...query, artist })}
                    />
                    <Field
                      label="Title"
                      {...fieldProps(1)}
                      value={query.title}
                      placeholder="Any title"
                      onInput={(title) => setQuery({ ...query, title })}
                    />
                  </Composer>
                ) : (
                  <Composer
                    key={screen}
                    onSubmit={save}
                    disabled={blocked}
                    title="Download preferences"
                    compact={compact}
                    hint={mainWidth < 60 ? "New downloads" : "Applies to new downloads"}
                    action="Save"
                  >
                    <Field
                      label={narrow ? "Folder" : "Save folder"}
                      {...fieldProps(0)}
                      value={settings.saveDir}
                      onInput={(saveDir) => setSettings({ ...settings, saveDir })}
                    />
                    <Field
                      label="Template"
                      {...fieldProps(1)}
                      value={settings.template}
                      onInput={(template) => setSettings({ ...settings, template })}
                    />
                    <Field
                      label={narrow ? "Video" : "Resolution"}
                      {...fieldProps(2)}
                      value={
                        settings.resolution === 2160 ? "2160p · 4K" : `${settings.resolution}p`
                      }
                    />
                    <Field
                      label={narrow ? "Parallel" : "Concurrent"}
                      {...fieldProps(3)}
                      value={String(settings.concurrency)}
                    >
                      {" "}
                      downloads
                    </Field>
                  </Composer>
                )}
                {screen === "settings" && rows >= (narrow ? 10 : 8) && (
                  <text fg={c.muted} wrapMode="none" truncate>
                    {mainWidth < 58
                      ? "{{artist}}  {{title}}  {{usdbId}}"
                      : "Folder example   {{artist}}/{{title}} [{{usdbId}}]"}
                  </text>
                )}
                {screen === "search" && !aside && (
                  <Recent songs={recent} onOpen={openRecent} limit={Math.min(4, rows - 11)} />
                )}
              </box>
            )}
            {screen === "results" && page && (
              <Results
                {...{
                  page,
                  index,
                  items,
                  rows,
                  settings,
                  onSelect: setIndex,
                  onActivate: activate,
                  onDetails: () => run("I"),
                }}
                width={mainWidth}
              />
            )}
            {screen === "queue" &&
              (items.length ? (
                <Transfers
                  items={items}
                  rows={rows}
                  width={mainWidth}
                  selection={position}
                  onSelect={setCursor}
                />
              ) : (
                <box flexGrow={1} justifyContent="center" alignItems="center" gap={1}>
                  <text fg={c.text}>
                    <b>No downloads yet</b>
                  </text>
                  <text fg={c.muted}>Press Enter on a song to download.</text>
                </box>
              ))}
          </box>
          {dock && (
            <box height={4} backgroundColor={c.surface} paddingX={1}>
              <Button fg={c.muted} onPress={() => navigate("queue")}>
                Downloads · {queueTitle}
                {screen !== "settings" && !blocked ? " · F3" : ""}
              </Button>
              <Transfers items={items} onSelect={openTransfer} rows={3} width={mainWidth - 2} />
            </box>
          )}
          <box flexGrow={1} justifyContent="center">
            {footer && (
              <box flexDirection="row" height={1}>
                {hasDetails && (
                  <Button bg={c.input} fg={c.text} onPress={() => run("F4")}>
                    {" "}
                    F4 Details{" "}
                  </Button>
                )}
                <Button
                  onPress={
                    hasDetails ? () => run("F4") : !notice ? () => navigate("queue") : undefined
                  }
                  flexGrow={1}
                  flexBasis={0}
                  fg={
                    notice
                      ? notice === "Settings saved."
                        ? c.success
                        : stopSearch
                          ? c.info
                          : c.warning
                      : c.muted
                  }
                  wrapMode="none"
                  truncate
                >
                  {hasDetails ? " " : ""}
                  {footer}
                </Button>
              </box>
            )}
            <PointerDisabled.Provider value={modal}>
              <Shortcuts
                run={run}
                canMove={canMove}
                hints={hints}
                width={mainWidth}
                lines={screen === "results" || !footer ? 2 : 1}
              />
            </PointerDisabled.Provider>
          </box>
        </box>
      </PointerDisabled.Provider>
      {palette && !question && (
        <CommandPalette
          commands={commands}
          close={() => setPalette(false)}
          width={width}
          height={height}
        />
      )}
      {message && !question && (
        <MessageDetails
          close={() => setMessage(undefined)}
          {...message}
          width={width}
          height={height}
        />
      )}
      {(question || quitting || discard) && (
        <Confirmation
          key={question?.path ?? (discard ? "discard" : "quit")}
          answer={answerByMouse}
          discard={!!discard && !question}
          path={question?.path}
          width={width}
          height={height}
        />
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
