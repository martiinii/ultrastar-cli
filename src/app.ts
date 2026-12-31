import { join } from "node:path";
import { type ConfirmOverwrite, type Settings, writePackage } from "./library.ts";
import { fetchVideo, type Report, type RunCommand } from "./media.ts";
import { downloadQueue } from "./queue.ts";
import type { openStore } from "./store.ts";
import type { createCatalog } from "./usdb.ts";

type Catalog = ReturnType<typeof createCatalog>;
type Store = ReturnType<typeof openStore>;

function songText(chart: Awaited<ReturnType<Catalog["chart"]>>, cover: boolean) {
  const headers = new Map(chart.headers);
  for (const key of ["BACKGROUND", "COVER", "AUDIO", "INSTRUMENTAL", "VOCALS"]) headers.delete(key);
  headers.set("MP3", "video.mp4");
  headers.set("VIDEO", "video.mp4");
  if (cover) headers.set("COVER", "cover.jpg");
  return [...Array.from(headers, ([key, value]) => `#${key}:${value}`), chart.body, ""].join("\n");
}

export function application(store: Store, catalog: Catalog, execute?: RunCommand) {
  const queue = downloadQueue(store.settings().concurrency);
  return {
    login: catalog.login,
    settings: store.settings,
    update(patch: Partial<Settings>) {
      const next = store.update(patch);
      queue.resize(next.concurrency);
      return next;
    },
    recent: () => store.recent(store.settings().saveDir),
    search: catalog.search,
    async download(
      id: number,
      overrides: Partial<Settings>,
      signal: AbortSignal,
      progress: Report,
      confirm?: ConfirmOverwrite,
    ) {
      const settings = store.settings(overrides);
      progress({ label: "Queued" });
      return queue.run(id, signal, async () => {
        progress({ label: "Reading USDB chart" });
        const chart = await catalog.chart(id, signal);
        const song = { usdbId: id, artist: chart.artist, title: chart.title };
        const path = await writePackage(
          settings,
          song,
          signal,
          async (stage) => {
            const source = await catalog.video(id, signal);
            await fetchVideo(song, source, settings.resolution, stage, signal, progress, execute);
            if (!Bun.file(join(stage, "video.mp4")).size) throw new Error("Missing video.mp4");
            progress({ label: "Writing song package" });
            const cover = await catalog.cover(id, signal);
            if (cover) await Bun.write(join(stage, "cover.jpg"), cover);
            await Bun.write(join(stage, "song.txt"), songText(chart, !!cover));
          },
          confirm,
        );
        try {
          store.record(song, settings.saveDir, path);
        } catch (cause) {
          throw new Error(
            `Saved to ${path}, but history could not be updated. Check app data permissions.`,
            { cause },
          );
        }
        return path;
      });
    },
  };
}

export type Application = ReturnType<typeof application>;
