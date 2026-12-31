import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import envPaths from "env-paths";
import { z } from "zod";
import { defaults, destination, InvalidSetting, type Settings, type Song } from "./library.ts";

const preferences = sqliteTable("preferences", {
  id: integer().primaryKey(),
  saveDir: text().notNull(),
  template: text().notNull(),
});
const history = sqliteTable("history", {
  path: text().primaryKey(),
  root: text().notNull(),
  usdbId: integer().notNull(),
  artist: text().notNull(),
  title: text().notNull(),
  completed: integer().notNull(),
});

const schema = z.strictObject({ saveDir: z.string(), template: z.string() });
function validate(value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidSetting("Expected saveDir and template settings.");
  destination(parsed.data, { artist: "Artist", title: "Title", usdbId: 1 });
  return parsed.data;
}

export function openStore(dir = envPaths("ultrastar-cli", { suffix: "" }).data) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sqlite = new Database(join(dir, "ultrastar.sqlite"), { create: true });
  try {
    sqlite.exec("PRAGMA busy_timeout = 5000");
    sqlite
      .transaction(() => {
        const row = sqlite.query("PRAGMA user_version").get() as { user_version: number };
        if (row.user_version > 1) throw new Error("Update UltraStar CLI to read this database.");
        if (row.user_version === 0)
          sqlite.exec(`
        CREATE TABLE preferences (id INTEGER PRIMARY KEY CHECK(id = 1), saveDir TEXT NOT NULL, template TEXT NOT NULL);
        CREATE TABLE history (path TEXT PRIMARY KEY, root TEXT NOT NULL, usdbId INTEGER NOT NULL,
          artist TEXT NOT NULL, title TEXT NOT NULL, completed INTEGER NOT NULL);
        CREATE INDEX recent ON history(root, completed DESC);
        PRAGMA user_version = 1;
      `);
      })
      .immediate();
  } catch (error) {
    sqlite.close();
    throw error;
  }
  const db = drizzle(sqlite);
  function settings(overrides: Partial<Settings> = {}) {
    const saved = db
      .select({ saveDir: preferences.saveDir, template: preferences.template })
      .from(preferences)
      .get();
    return validate({ ...defaults, ...saved, ...overrides });
  }
  return {
    settings,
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
    close: () => sqlite.close(),
  };
}
