import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openStore } from "../src/store.ts";
import { createCatalog } from "../src/usdb.ts";
import { signedIn } from "./harness.ts";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});
function directory() {
  const dir = mkdtempSync(join(tmpdir(), "ultrastar-db-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function open(dir = directory()) {
  const store = openStore(dir);
  cleanup.push(store.close);
  return store;
}

test("2.0.0 migrates the preview database in place once and keeps saved preferences and history", () => {
  const dir = directory();
  const file = join(dir, "ultrastar.sqlite");
  const db = new Database(file, { create: true });
  db.exec(`CREATE TABLE preferences(id INTEGER PRIMARY KEY, saveDir TEXT, template TEXT);
    INSERT INTO preferences VALUES (1,'karaoke','{{title}}');
    CREATE TABLE history(path TEXT PRIMARY KEY,root TEXT,usdbId INTEGER,artist TEXT,title TEXT,completed INTEGER);
    PRAGMA user_version=1;`);
  db.run("INSERT INTO history VALUES(?, ?, 42, 'Artist', 'Title', 100)", [
    "saved",
    resolve("karaoke"),
  ]);
  db.close();
  const store = openStore(dir);
  expect(store.settings()).toEqual({
    saveDir: "karaoke",
    template: "{{title}}",
    resolution: 1080,
    concurrency: 4,
  });
  expect(store.recent("karaoke")[0]?.usdbId).toBe(42);
  store.update({ resolution: 2160, concurrency: 2 });
  store.close();
  const again = open(dir);
  expect(again.settings().resolution).toBe(2160);
  expect(again.settings().concurrency).toBe(2);
  if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("unknown future versions fail closed and malformed migrations roll back", () => {
  const dir = directory();
  const file = join(dir, "ultrastar.sqlite");
  const db = new Database(file, { create: true });
  db.exec("PRAGMA user_version=50");
  expect(() => openStore(dir)).toThrow("Update");
  db.exec("PRAGMA user_version=1; CREATE TABLE preferences(id INTEGER, concurrency INTEGER)");
  expect(() => openStore(dir)).toThrow();
  expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 });
  expect(db.query("SELECT name FROM pragma_table_info('preferences')").all()).toEqual([
    { name: "id" },
    { name: "concurrency" },
  ]);
  db.close();
});

test("fresh sign-in registers once across concurrent requests, reuses the saved account on restart", async () => {
  const dir = directory();
  const actions: string[] = [];
  const forms: URLSearchParams[] = [];
  const request = async (url: string, init: RequestInit) => {
    const link = new URL(url).searchParams.get("link") ?? "";
    actions.push(link);
    if (link === "list") {
      expect(new Headers(init.headers).get("cookie")).toBe("sid=abc");
      return new Response("No results");
    }
    forms.push(init.body as URLSearchParams);
    return link === "register" ? new Response('<input name="pass2">') : signedIn();
  };
  const store = openStore(dir);
  const catalog = createCatalog(store, request, {});
  const signal = new AbortController().signal;
  await Promise.all([
    catalog.login(signal),
    catalog.search({}, signal),
    catalog.search({}, signal),
  ]);
  expect(actions).toEqual(["register", "login", "list", "list"]);
  const user = forms[0]?.get("user");
  const pass = forms[0]?.get("pass");
  expect(user).toBeTruthy();
  expect(pass?.length).toBeGreaterThan(12);
  expect(forms[0]?.get("pass2")).toBe(pass);
  expect(forms[0]?.get("mail")).toBe(`${user}@example.com`);
  expect(forms[1]?.get("pass")).toBe(pass);
  expect(JSON.stringify(store.settings())).not.toContain(String(pass));
  store.close();
  await createCatalog(open(dir), request, {}).login(signal);
  expect(actions.at(-1)).toBe("login");
  expect(actions.filter((a) => a === "register")).toHaveLength(1);
  expect(forms[2]?.get("user")).toBe(user);
  expect(forms[2]?.get("pass")).toBe(pass);
});

test("startup recovers a pending account without repeating registration", async () => {
  const dir = directory();
  const previous = openStore(dir);
  const pending = previous.account();
  previous.close();
  const store = open(dir);
  const catalog = createCatalog(
    store,
    async (url, init) => {
      expect(url).toEndWith("?link=login");
      const form = init.body as URLSearchParams;
      expect(form.get("user")).toBe(pending.user);
      expect(form.get("pass")).toBe(pending.pass);
      return signedIn();
    },
    {},
  );
  await catalog.login(new AbortController().signal);
  expect(store.account().registered).toBe(true);
});

test("a pending identity that never registered can complete signup", async () => {
  const store = open();
  const pending = store.account();
  const actions: string[] = [];
  const catalog = createCatalog(
    store,
    async (url, init) => {
      actions.push(new URL(url).searchParams.get("link") ?? "");
      expect((init.body as URLSearchParams).get("user")).toBe(pending.user);
      if (actions.length === 1) return new Response("Welcome, Please login ...");
      if (url.includes("register")) return new Response('<input name="pass2">');
      return signedIn();
    },
    {},
  );
  await catalog.login(new AbortController().signal);
  expect(actions).toEqual(["login", "register", "login"]);
  expect(store.account().registered).toBe(true);
});

test("ambiguous login responses never confirm an account or trigger registration", async () => {
  const store = open();
  store.account();
  const responses = [
    new Response("Service unavailable", { headers: { "set-cookie": "sid=guest" } }),
    new Response('<a href="?link=logout">Logout</a>'),
  ];
  for (const response of responses) {
    const catalog = createCatalog(
      store,
      async (url) => {
        expect(url).toEndWith("?link=login");
        return response;
      },
      {},
    );
    await expect(catalog.login(new AbortController().signal)).rejects.toThrow("Try again later");
    expect(store.account().registered).toBe(false);
  }
});

test("failed login with a guest cookie is rejected and retry uses the same identity", async () => {
  const store = open();
  const users: string[] = [];
  let fail = true;
  const catalog = createCatalog(
    store,
    async (url, init) => {
      users.push((init.body as URLSearchParams).get("user") ?? "");
      if (url.includes("register")) return new Response('<input name="pass2">');
      return fail
        ? new Response('<input name="pass" type="password">', {
            headers: { "set-cookie": "sid=guest" },
          })
        : signedIn();
    },
    {},
  );
  const signal = new AbortController().signal;
  await expect(catalog.login(signal)).rejects.toThrow("login failed");
  expect(store.account().registered).toBe(false);
  fail = false;
  await catalog.login(signal);
  expect(new Set(users).size).toBe(1);
  expect(users).toHaveLength(3);
  expect(store.account().registered).toBe(true);
});

test("a partial manual identity does not silently register or expose credentials", async () => {
  let calls = 0;
  const catalog = createCatalog(
    open(),
    async () => {
      calls++;
      return new Response();
    },
    { USDB_PASS: "private" },
  );
  await expect(catalog.login(new AbortController().signal)).rejects.toThrow("Set both");
  expect(calls).toBe(0);
});

test("cancelling one sign-in waiter leaves the other signed in", async () => {
  const gate = Promise.withResolvers<Response>();
  const catalog = createCatalog(open(), async () => gate.promise, {
    USDB_USER: "fixture",
    USDB_PASS: "secret",
  });
  const one = new AbortController();
  const other = new AbortController();
  const login = catalog.login(one.signal);
  const waiting = catalog.login(other.signal);
  one.abort();
  gate.resolve(signedIn());
  await expect(login).rejects.toThrow();
  await waiting;
});

test("an expired session signs in again once without registering a second account", async () => {
  let login = 0,
    register = 0,
    reads = 0;
  const catalog = createCatalog(
    open(),
    async (url, init) => {
      if (url.includes("register")) {
        register++;
        return new Response("");
      }
      if (url.includes("login")) return signedIn(`sid=${++login}`);
      reads++;
      expect(new Headers(init.headers).get("cookie")).toBe(`sid=${reads}`);
      return new Response(reads === 1 ? "Welcome, Please login ..." : "No results");
    },
    {},
  );
  await catalog.search({}, new AbortController().signal);
  expect({ register, login, reads }).toEqual({ register: 1, login: 2, reads: 2 });
});
