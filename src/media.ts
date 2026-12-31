import { z } from "zod";
import type { Song } from "./library.ts";

export type Progress = { label: string; percent?: number; speed?: number; eta?: number };
export type Report = (progress: Progress) => void;

async function readLines(stream: ReadableStream<Uint8Array>, line: (text: string) => void) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/[\r\n]/);
    buffer = lines.pop() ?? "";
    for (const text of lines) if (text) line(text);
  }
  if (buffer) line(buffer + decoder.decode());
}

export function missingTools() {
  return ["yt-dlp", "ffmpeg", "ffprobe"].filter((program) => !Bun.which(program));
}

async function run(
  command: string[],
  cwd: string,
  signal: AbortSignal,
  line?: (text: string) => void,
) {
  signal.throwIfAborted();
  const missing = missingTools();
  if (missing.length)
    throw new Error(`Missing ${missing.join(", ")}. Install yt-dlp and FFmpeg on PATH.`);
  const env = { ...process.env };
  delete env.USDB_USER;
  delete env.USDB_PASS;
  const child = Bun.spawn(command, {
    env,
    cwd,
    signal,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const discard = () => {};
  const [output, code] = await Promise.all([
    line ? readLines(child.stdout, line).then(() => "") : new Response(child.stdout).text(),
    child.exited,
    readLines(child.stderr, line ?? discard),
  ]);
  signal.throwIfAborted();
  if (code !== 0)
    throw new Error(
      `${command[0]} exited with code ${code}. Check the source and your media tools.`,
    );
  return output;
}

export type RunCommand = typeof run;

const searchResult = z.object({
  id: z.string().regex(/^[\w-]{11}$/),
  url: z.string().nullish(),
  webpage_url: z.string().nullish(),
  original_url: z.string().nullish(),
  live_status: z.string().nullish(),
});

async function searchVideo(song: Song, stage: string, signal: AbortSignal, execute: RunCommand) {
  const results = await execute(
    [
      "yt-dlp",
      "--ignore-config",
      "--flat-playlist",
      "--skip-download",
      "--dump-json",
      "--",
      `ytsearch5:${song.artist} ${song.title}`,
    ],
    stage,
    signal,
  );
  for (const line of results.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let item: unknown;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }
    const { data } = searchResult.safeParse(item);
    if (!data || data.live_status === "is_live" || data.live_status === "is_upcoming") continue;
    if ([data.url, data.webpage_url, data.original_url].some((url) => url?.includes("/shorts/")))
      continue;
    return data.id;
  }
  throw new Error("No suitable video found on USDB or YouTube.");
}

const template = [
  "download:ultrastar",
  "%(info.vcodec)s",
  "%(info.acodec)s",
  "%(progress.downloaded_bytes)s",
  "%(progress.total_bytes)s",
  "%(progress.total_bytes_estimate)s",
  "%(progress.fragment_index)s",
  "%(progress.fragment_count)s",
  "%(progress.speed)s",
  "%(progress.eta)s",
].join("|");

function progressLine(line: string, report: Report) {
  const [prefix, video, audio, ...fields] = line.split("|");
  if (prefix !== "ultrastar" || fields.length !== 7) return;
  const [bytes, total, estimate, fragment, count, speed, eta] = fields.map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const size = total || estimate;
  const ratio = size > 0 && bytes >= 0 ? bytes / size : count > 0 ? fragment / count : NaN;
  report({
    label: video === "none" ? "Audio" : audio === "none" ? "Video" : "Media",
    percent: Number.isFinite(ratio)
      ? Math.min(100, Math.max(0, Math.floor(ratio * 100)))
      : undefined,
    speed: Number.isFinite(speed) && speed > 0 ? speed : undefined,
    eta: Number.isFinite(eta) && eta >= 0 ? eta : undefined,
  });
}

const probe = z.object({
  streams: z.array(z.object({ codec_type: z.string() })),
  format: z.object({ format_name: z.string() }),
});

export async function fetchVideo(
  song: Song,
  linkedId: string | undefined,
  resolution: number,
  stage: string,
  signal: AbortSignal,
  report: Report,
  execute = run,
) {
  if (!linkedId) report({ label: "Searching YouTube" });
  const id = linkedId ?? (await searchVideo(song, stage, signal, execute));
  signal.throwIfAborted();
  report({ label: `Requesting ${resolution}p` });
  await execute(
    [
      "yt-dlp",
      "--ignore-config",
      "--no-playlist",
      "--quiet",
      "--progress",
      "--newline",
      "--progress-delta",
      "0.25",
      "--progress-template",
      template,
      "-f",
      "bv+ba/b",
      "-S",
      `res:${resolution},ext`,
      "--merge-output-format",
      "mp4",
      "--remux-video",
      "mp4",
      "-o",
      "video.%(ext)s",
      "--",
      `https://youtu.be/${id}`,
    ],
    stage,
    signal,
    (line) => progressLine(line, report),
  );
  report({ label: "Checking MP4" });
  const output = await execute(
    [
      "ffprobe",
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type:format=format_name",
      "-of",
      "json",
      "video.mp4",
    ],
    stage,
    signal,
  );
  let media: z.infer<typeof probe>;
  try {
    media = probe.parse(JSON.parse(output));
  } catch (cause) {
    throw new Error("Cannot read FFprobe output.", { cause });
  }
  const types = media.streams.map((s) => s.codec_type);
  if (
    !media.format.format_name.split(",").includes("mp4") ||
    !types.includes("audio") ||
    !types.includes("video")
  ) {
    throw new Error("Expected an MP4 with both audio and video.");
  }
}
