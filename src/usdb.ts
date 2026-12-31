import { join } from "node:path";
import { decodeHTML } from "entities";
import envPaths from "env-paths";
import { z } from "zod";
import type { Song } from "./library.ts";

const credentials = z.object({ user: z.string().min(1), pass: z.string().min(1) });
type Credentials = z.infer<typeof credentials>;
export type Search = { artist?: string; title?: string; page?: number };
export type Page = { page: number; totalPages: number; songs: (Song & { languages: string[] })[] };
type Request = (url: string, init: RequestInit) => Promise<Response>;

async function loadCredentials() {
  const { USDB_USER: user, USDB_PASS: pass } = process.env;
  const legacy = Bun.file(
    join(envPaths("ultrascrap-cli", { suffix: "" }).cache, "credentials.json"),
  );
  let value: unknown = { user, pass };
  if (user === undefined && pass === undefined && (await legacy.exists())) {
    value = await legacy.json().catch(() => null);
  }
  const result = credentials.safeParse(value);
  if (!result.success) throw new Error("Set USDB_USER and USDB_PASS to sign in to USDB.");
  return result.data;
}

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

export function createCatalog(
  request: Request = fetch,
  credentialsForLogin: () => Promise<Credentials> = loadCredentials,
) {
  let cookie: string | undefined;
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

  async function login(signal: AbortSignal) {
    if (cookie) return;
    const { user, pass } = await credentialsForLogin();
    const response = await send(
      "index.php?link=login",
      signal,
      new URLSearchParams({ user, pass, login: "Login" }),
    );
    const pairs = response.headers.getSetCookie().map((c) => c.split(";", 1)[0]);
    await response.body?.cancel();
    if (!pairs.length) throw new Error("USDB login failed. Check USDB_USER and USDB_PASS.");
    cookie = pairs.join("; ");
  }

  return {
    async search({ artist, title, page = 1 }: Search, signal: AbortSignal) {
      await login(signal);
      const form = new URLSearchParams({
        order: "lastchange",
        ud: "desc",
        limit: "20",
        start: String((page - 1) * 20),
      });
      if (artist?.trim()) form.set("interpret", artist.trim());
      if (title?.trim()) form.set("title", title.trim());
      return parsePage(await (await send("?link=list", signal, form)).text(), page);
    },
    async chart(id: number, signal: AbortSignal) {
      await login(signal);
      const response = await send(`?link=editsongs&id=${id}`, signal);
      return parseChart(await response.text(), id);
    },
    async video(id: number, signal: AbortSignal) {
      await login(signal);
      const response = await send(`?link=detail&id=${id}`, signal);
      return videoId(await response.text());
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
