import { useState } from "react";
import type { Application } from "./app.ts";
import { Skipped, type Song } from "./library.ts";
import type { Progress } from "./media.ts";
import { progressText } from "./progress.ts";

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

type Transfer = {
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

export const palette = {
  bg: "#0c1220",
  surface: "#131e30",
  edge: "#354763",
  muted: "#a2b3cd",
  ink: "#edf4ff",
  mint: "#62e6c3",
  violet: "#b8a5ff",
  amber: "#ffd07c",
  red: "#ff949c",
  selection: "#233c51",
};

export function Transfers({
  items,
  selection,
  rows,
  width,
}: {
  items: Transfer[];
  selection?: number;
  rows: number;
  width: number;
}) {
  const c = palette;
  const count = Math.max(1, Math.floor(rows / 3));
  const firstActive = items.findIndex((item) => item.state === "active");
  const focus = selection ?? (firstActive >= 0 ? firstActive : items.length - 1);
  const first = Math.max(
    0,
    Math.min(items.length - count, selection === undefined ? focus : focus - Math.floor(count / 2)),
  );
  const size = Math.max(8, Math.min(50, width - 7));
  return (
    <box overflow="hidden">
      {items.length === 0 && (
        <box gap={1}>
          <text fg={c.muted}>No downloads yet</text>
          <text fg={c.muted}>
            Press Enter on a result. You can keep browsing as songs download.
          </text>
        </box>
      )}
      {items.slice(first, first + count).map(({ song, state, progress }, i) => {
        const selected = first + i === selection;
        const color = { done: c.mint, skipped: c.muted, error: c.red, active: c.violet }[state];
        const mark = {
          done: "✓",
          skipped: "–",
          error: "!",
          active: progress.label === "Queued" ? "◷" : "↓",
        }[state];
        const filled = Math.round((size * (progress.percent ?? 0)) / 100);
        return (
          <box key={song.usdbId} height={3} backgroundColor={selected ? c.selection : undefined}>
            <text truncate fg={selected ? c.mint : c.ink}>
              <span fg={color}>{selected ? "›" : mark}</span> {song.artist} — {song.title}
            </text>
            <text truncate fg={color}>
              {" "}
              {progressText(progress)}
            </text>
            {progress.percent !== undefined && (
              <text>
                {" "}
                <span fg={c.mint}>{"━".repeat(filled)}</span>
                <span fg={c.edge}>{"─".repeat(size - filled)}</span>
              </text>
            )}
          </box>
        );
      })}
    </box>
  );
}
