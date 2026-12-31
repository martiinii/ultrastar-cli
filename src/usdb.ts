import { decodeHTML } from "entities";
import type { Song } from "./library.ts";
import type { openStore } from "./store.ts";

export type Search = { artist?: string; title?: string; page?: number };
export type Page = { page: number; totalPages: number; songs: (Song & { languages: string[] })[] };
type Request = (url: string, init: RequestInit) => Promise<Response>;

function parsePage(html: string, page: number): Page {
  const count = html.match(/<br>There are\s+\d+\s+results? on\s+(\d+)\s+page/);
  const songs: Page["songs"] = [];
  for (const [row] of html.matchAll(/<tr class="list_tr[12].*?>\s*([\s\S]*?)\s*<\/tr>/gm)) {
    const usdbId = Number(row.match(/show_detail\((\d+)\)/)?.[1]);
    const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) =>
      decodeHTML((m[1] ?? "").replace(/<[^>]*>/g, ""))
        .replace(/\p{Cc}/gu, " ")
        .trim(),
    );
    const [artist, title, , , , , language] = cells;
    if (!Number.isSafeInteger(usdbId) || usdbId <= 0 || !artist || !title || !language) continue;
    songs.push({ usdbId, artist, title, languages: language.toLowerCase().split(/,\s*/) });
  }
  if (!count && !songs.length && !/no results|0 results|no songs found/i.test(html)) {
    throw new Error("Unrecognized USDB response. Check your login and the USDB page format.");
  }
  return { page, totalPages: Number(count?.[1] ?? (songs.length ? page : 0)), songs };
}

function parseChart(html: string, usdbId: number) {
  const raw = html.match(/<textarea.*?>([\s\S]*?)<\/textarea>/m)?.[1];
  if (!raw) throw new Error("USDB did not return a chart. Check your login and song ID.");
  const text = decodeHTML(raw).replace(/\r\n?/g, "\n");
  const headers = new Map<string, string>();
  for (const [, name, value] of text.matchAll(/^#([^:\n]+):(.*)$/gm)) {
    if (name && value) headers.set(name.trim().toUpperCase(), value.trim());
  }
  const artist = headers.get("ARTIST");
  const title = headers.get("TITLE");
  const body = text.replace(/^#.*:.*$[\n\r]*/gm, "").trim();
  if (
    !artist ||
    !title ||
    !/^[:*FRG]\s+-?\d+\s+\d+\s+-?\d+/m.test(body) ||
    !/(^|\n)E$/.test(body)
  ) {
    throw new Error("Incomplete USDB chart.");
  }
  return { usdbId, artist, title, headers, body };
}

function videoId(html: string) {
  const comments = html.matchAll(/<td>\d+\.\d+\.\d+ - \d+:\d+.*?<\/td>[\s\S]*?<\/td>/gm);
  for (const [comment] of comments) {
    const match = comment.match(
      /<td>(\d+\.\d+\.\d+) - (\d+:\d+)[\s\S]*src="(https?:\/\/[^"]*?youtu\.?be[^"]*)"/m,
    );
    if (!match?.[3] || !URL.canParse(match[3])) continue;
    const url = new URL(match[3]);
    if (!/^(?:www\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)$/i.test(url.hostname)) continue;
    const id = url.searchParams.get("v") ?? url.pathname.split("/").pop();
    if (id && /^[\w-]{11}$/.test(id)) return id;
  }
}

type IdentityStore = Pick<ReturnType<typeof openStore>, "account" | "registered">;

export function createCatalog(
  store: IdentityStore,
  request: Request = fetch,
  env: Record<string, string | undefined> = process.env,
) {
  let cookie: string | undefined;
  let signingIn: { promise: Promise<void>; controller: AbortController; users: number } | undefined;

  async function send(path: string, signal: AbortSignal, form?: URLSearchParams) {
    signal.throwIfAborted();
    const response = await request(`https://usdb.animux.de/${path}`, {
      method: form ? "POST" : "GET",
      body: form,
      headers: cookie ? { Cookie: cookie } : {},
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok)
      throw new Error(
        `USDB returned HTTP ${response.status}. Check your login or try again later.`,
      );
    return response;
  }

  async function requestSession(user: string, pass: string, signal: AbortSignal) {
    const response = await send(
      "index.php?link=login",
      signal,
      new URLSearchParams({ user, pass, login: "Login" }),
    );
    const html = await response.text();
    signal.throwIfAborted();
    // USDB renders the guest greeting before processing a successful login.
    if (!/<a\b[^>]*\bhref=["']?[^"'\s>]*[?&]link=logout\b/i.test(html)) {
      if (loginForm(html)) return undefined;
      throw new Error("Unrecognized USDB login response. Try again later.");
    }
    const pairs = response.headers
      .getSetCookie()
      .map((c) => c.split(";", 1)[0])
      .filter((pair) => pair && /^[^=]+=.+/.test(pair));
    if (!pairs.length) throw new Error("USDB did not return a session cookie. Try again later.");
    return pairs.join("; ");
  }

  async function authenticate(signal: AbortSignal) {
    const { USDB_USER, USDB_PASS } = env;
    const manual = USDB_USER !== undefined || USDB_PASS !== undefined;
    const account = manual
      ? { user: USDB_USER, pass: USDB_PASS, registered: true, fresh: false }
      : store.account();
    const { user, pass } = account;
    if (!user || !pass)
      throw new Error("Set both USDB_USER and USDB_PASS or unset both for automatic login.");

    // A previous run may have created the account without verifying it locally.
    let session = account.fresh ? undefined : await requestSession(user, pass, signal);
    if (!session && !account.registered) {
      const registration = await send(
        "index.php?link=register",
        signal,
        new URLSearchParams({
          user,
          mail: `${user}@example.com`,
          pass,
          pass2: pass,
          sprache: "English",
          Submit: "Submit",
        }),
      );
      // The registration form can still appear after success. Verify by signing in.
      await registration.text();
      session = await requestSession(user, pass, signal);
    }
    if (!session) throw new Error("USDB login failed. Retry or set USDB_USER and USDB_PASS.");
    if (!account.registered) store.registered();
    cookie = session;
  }

  // Cancelling one job must not end the session setup for other jobs.
  async function login(signal: AbortSignal) {
    signal.throwIfAborted();
    if (cookie) return;
    if (!signingIn) {
      const controller = new AbortController();
      signingIn = {
        controller,
        users: 0,
        promise: authenticate(controller.signal).finally(() => {
          signingIn = undefined;
        }),
      };
    }
    const current = signingIn;
    current.users++;
    const cancel = () => {
      if (--current.users === 0) current.controller.abort();
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await current.promise;
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  function loginForm(html: string) {
    return (
      /<input\b[^>]*name=["']?pass(?:["'\s>])/i.test(html) || /Welcome, Please login/i.test(html)
    );
  }

  async function pageText(path: string, signal: AbortSignal, form?: URLSearchParams) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await login(signal);
      const usedCookie = cookie;
      const response = await send(path, signal, form);
      const html = await response.text();
      if (!loginForm(html)) return html;
      if (cookie === usedCookie) cookie = undefined;
    }
    throw new Error("USDB session expired. Retry to sign in again.");
  }

  return {
    login,
    async search({ artist, title, page = 1 }: Search, signal: AbortSignal) {
      const form = new URLSearchParams({
        order: "lastchange",
        ud: "desc",
        limit: "20",
        start: String((page - 1) * 20),
      });
      if (artist?.trim()) form.set("interpret", artist.trim());
      if (title?.trim()) form.set("title", title.trim());
      return parsePage(await pageText("?link=list", signal, form), page);
    },
    async chart(id: number, signal: AbortSignal) {
      return parseChart(await pageText(`?link=editsongs&id=${id}`, signal), id);
    },
    async video(id: number, signal: AbortSignal) {
      return videoId(await pageText(`?link=detail&id=${id}`, signal));
    },
    async cover(id: number, signal: AbortSignal) {
      await login(signal);
      try {
        const response = await send(`data/cover/${id}.jpg`, signal);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return bytes;
      } catch {
        signal.throwIfAborted();
      }
    },
  };
}
