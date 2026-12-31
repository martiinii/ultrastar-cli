import type { Database } from "bun:sqlite";

// Append only. The array position + 1 is the SQLite user_version, independent of npm versions.
const migrations = [
  // Initial rewrite preview.
  `CREATE TABLE preferences (id INTEGER PRIMARY KEY CHECK(id = 1), saveDir TEXT NOT NULL, template TEXT NOT NULL);
   CREATE TABLE history (path TEXT PRIMARY KEY, root TEXT NOT NULL, usdbId INTEGER NOT NULL,
     artist TEXT NOT NULL, title TEXT NOT NULL, completed INTEGER NOT NULL);
   CREATE INDEX recent ON history(root, completed DESC);`,
  // 2.0.0
  `ALTER TABLE preferences ADD COLUMN resolution INTEGER NOT NULL DEFAULT 1080;
   ALTER TABLE preferences ADD COLUMN concurrency INTEGER NOT NULL DEFAULT 4;
   CREATE TABLE account (id INTEGER PRIMARY KEY CHECK(id = 1), user TEXT NOT NULL,
     pass TEXT NOT NULL, registered INTEGER NOT NULL DEFAULT 0);`,
];

export function migrate(db: Database) {
  db.exec("PRAGMA busy_timeout = 5000");
  db.transaction(() => {
    const current = db
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()?.user_version;
    if (current === undefined || current < 0 || current > migrations.length)
      throw new Error("Update UltraStar CLI to read this database.");
    for (const sql of migrations.slice(current)) db.exec(sql);
    if (current !== migrations.length) db.exec(`PRAGMA user_version = ${migrations.length}`);
  }).immediate();
}
