import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import envPaths from "env-paths";
import { z } from "zod";
import {
  defaults,
  destination,
  InvalidSetting,
  resolutions,
  type Settings,
  type Song,
} from "./library.ts";
import { migrate } from "./migrations.ts";

const preferences = sqliteTable("preferences", {
  id: integer().primaryKey(),
  saveDir: text().notNull(),
  template: text().notNull(),
  resolution: integer().notNull(),
  concurrency: integer().notNull(),
});
const account = sqliteTable("account", {
  id: integer().primaryKey(),
  user: text().notNull(),
  pass: text().notNull(),
  registered: integer({ mode: "boolean" }).notNull(),
});
const history = sqliteTable("history", {
  path: text().primaryKey(),
  root: text().notNull(),
  usdbId: integer().notNull(),
  artist: text().notNull(),
  title: text().notNull(),
  completed: integer().notNull(),
});

const schema = z.strictObject({
  saveDir: z.string(),
  template: z.string(),
  resolution: z.literal(resolutions),
  concurrency: z.int().positive(),
});
function validate(value: unknown): Settings {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new InvalidSetting(
      "Check saveDir, template, resolution (480, 720, 1080, 1440 or 2160) and concurrency (positive integer).",
    );
  destination(parsed.data, { artist: "Artist", title: "Title", usdbId: 1 });
  return parsed.data;
}

export function openStore(dir = envPaths("ultrastar-cli", { suffix: "" }).data) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "ultrastar.sqlite");
  const sqlite = new Database(file, { create: true });
  try {
    if (process.platform !== "win32") chmodSync(file, 0o600);
    migrate(sqlite);
  } catch (error) {
    sqlite.close(true);
    throw error;
  }
  const db = drizzle(sqlite);
  function settings(overrides: Partial<Settings> = {}) {
    const saved = db
      .select({
        saveDir: preferences.saveDir,
        template: preferences.template,
        resolution: preferences.resolution,
        concurrency: preferences.concurrency,
      })
      .from(preferences)
      .get();
    return validate({ ...defaults, ...saved, ...overrides });
  }
  return {
    settings,
    // Reserve the identity before making any network request, including across CLI processes.
    account() {
      return sqlite
        .transaction(() => {
          const saved = db.select().from(account).get();
          if (saved) return { ...saved, fresh: false };
          const created = {
            id: 1,
            user: `us-${randomBytes(6).toString("hex")}`,
            pass: randomBytes(15).toString("base64url"),
            registered: false,
          };
          db.insert(account).values(created).run();
          return { ...created, fresh: true };
        })
        .immediate();
    },
    registered() {
      db.update(account).set({ registered: true }).where(eq(account.id, 1)).run();
    },
    update(patch: Partial<Settings>) {
      return sqlite
        .transaction(() => {
          const next = settings(patch);
          db.insert(preferences)
            .values({ id: 1, ...next })
            .onConflictDoUpdate({ target: preferences.id, set: next })
            .run();
          return next;
        })
        .immediate();
    },
    record(song: Song, saveDir: string, path: string) {
      const row = { ...song, path, root: resolve(saveDir), completed: Date.now() };
      db.insert(history).values(row).onConflictDoUpdate({ target: history.path, set: row }).run();
    },
    recent(saveDir: string) {
      return db
        .select()
        .from(history)
        .where(eq(history.root, resolve(saveDir)))
        .orderBy(desc(history.completed))
        .limit(15)
        .all();
    },
    // Finalize Drizzle's prepared statements immediately so Windows releases the file.
    close: () => sqlite.close(true),
  };
}
