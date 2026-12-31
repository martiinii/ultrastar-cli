import { useState } from "react";
import type { Application } from "./app.ts";
import { Skipped, type Song } from "./library.ts";
import type { Progress } from "./media.ts";
import { Clickable, type SelectIndex, useListWindow } from "./pointer.tsx";
import { progressText } from "./progress.ts";
import { theme as c } from "./theme.ts";

// Own every operation for the lifetime of the renderer. SQLite closes after close() settles.
export class Tasks {
  private pending = new Map<AbortController, Promise<void>>();
  start(job: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    const promise = job(controller.signal).finally(() => this.pending.delete(controller));
    this.pending.set(controller, promise);
    return () => controller.abort();
  }
  async close() {
    for (const controller of this.pending.keys()) controller.abort();
    await Promise.allSettled(this.pending.values());
  }
}

export type Transfer = {
  song: Song;
  progress: Progress;
  state: "active" | "done" | "error" | "skipped";
  cancel: () => void;
};
type Question = { path: string; answer: (replace: boolean) => void };

export function useTransfers(app: Application, tasks: Tasks, notify: (message: string) => void) {
  const [items, setItems] = useState<Transfer[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [recent, setRecent] = useState(app.recent);

  function confirm(path: string, signal: AbortSignal) {
    return new Promise<boolean>((resolve) => {
      function cancel() {
        answer(false);
      }
      function answer(replace: boolean) {
        signal.removeEventListener("abort", cancel);
        setQuestions((prev) => prev.filter((q) => q.answer !== answer));
        resolve(replace);
      }
      signal.addEventListener("abort", cancel, { once: true });
      setQuestions((prev) => [...prev, { path, answer }]);
    });
  }

  function start(song: Song) {
    const same = (item: Transfer) => item.song.usdbId === song.usdbId;
    if (items.some((item) => same(item) && item.state === "active")) {
      notify("Already in the queue. Press F3 to manage downloads.");
      return;
    }
    function update(progress: Progress, state: Transfer["state"] = "active") {
      setItems((prev) => prev.map((item) => (same(item) ? { ...item, progress, state } : item)));
    }
    const cancel = tasks.start(async (signal) => {
      try {
        await app.download(song.usdbId, {}, signal, update, (path, abort) => {
          update({ label: "Waiting for confirmation" });
          return confirm(path, abort);
        });
        update({ label: "Saved" }, "done");
        setRecent(app.recent());
      } catch (error) {
        if (signal.aborted || error instanceof Skipped) {
          update({ label: signal.aborted ? "Cancelled" : "Kept original" }, "skipped");
        } else {
          const message = error instanceof Error ? error.message : "Download failed.";
          update({ label: message }, "error");
          notify(message);
        }
      }
    });
    setItems((prev) => [
      ...prev.filter(
        (item, index) => !same(item) && (item.state === "active" || index >= prev.length - 14),
      ),
      { song, cancel, state: "active", progress: { label: "Queued" } },
    ]);
    notify("");
  }
  return { items, start, question: questions[0], recent, refresh: () => setRecent(app.recent()) };
}

export function Transfers({
  items,
  selection,
  onSelect,
  rows,
  width,
}: {
  items: Transfer[];

  rows: number;
  width: number;
} & (
  | { selection: number; onSelect: SelectIndex }
  | { selection?: undefined; onSelect: (index: number) => void }
)) {
  const count = Math.max(1, Math.floor(rows / 3));
  const firstActive = items.findIndex((item) => item.state === "active");
  const follow = Math.max(0, firstActive >= 0 ? firstActive : items.length - 1);
  const { first, scroll } = useListWindow(
    items.length,
    count,
    selection,
    selection === undefined ? undefined : onSelect,
    follow,
  );
  const size = Math.max(1, width - 4);
  return (
    <box overflow="hidden" {...scroll} flexGrow={selection === undefined ? 0 : 1}>
      {items.slice(first, first + count).map(({ song, state, progress }, i) => {
        const selected = first + i === selection;
        const color = { done: c.success, skipped: c.muted, error: c.error, active: c.info }[state];
        const mark = {
          done: "✓",
          skipped: "–",
          error: "!",
          active: progress.label === "Queued" ? "○" : "↓",
        }[state];
        const filled = Math.round((size * (progress.percent ?? 0)) / 100);
        return (
          <Clickable
            key={song.usdbId}
            onPress={() => onSelect(first + i)}
            height={3}
            backgroundColor={selected ? c.activeRow : undefined}
          >
            <text wrapMode="none" truncate fg={c.text}>
              <span fg={color}>{selected ? "›" : mark}</span> {song.artist} — {song.title}
            </text>
            <text wrapMode="none" truncate fg={state === "active" ? c.muted : color}>
              {"  "}
              {progressText(progress)}
            </text>
            {progress.percent !== undefined && (
              <text>
                {"  "}
                <span fg={c.info}>{"━".repeat(filled)}</span>
                <span fg={c.border}>{"━".repeat(size - filled)}</span>
              </text>
            )}
          </Clickable>
        );
      })}
    </box>
  );
}
