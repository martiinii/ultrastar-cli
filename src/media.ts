import { z } from "zod";

async function run(command: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  for (const program of ["yt-dlp", "ffmpeg", "ffprobe"]) {
    if (!Bun.which(program))
      throw new Error(`Missing ${program}. Install yt-dlp and FFmpeg on PATH.`);
  }
  const env = { ...process.env };
  delete env.USDB_USER;
  delete env.USDB_PASS;
  const child = Bun.spawn(command, {
    env,
    cwd,
    signal,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  signal.throwIfAborted();
  if (code !== 0)
    throw new Error(
      `${command[0]} exited with code ${code}. Check the source and your media tools.`,
    );
  return output;
}

export type RunCommand = typeof run;

const probe = z.object({
  streams: z.array(z.object({ codec_type: z.string() })),
  format: z.object({ format_name: z.string() }),
});

export async function fetchVideo(id: string, stage: string, signal: AbortSignal, execute = run) {
  await execute(
    [
      "yt-dlp",
      "--ignore-config",
      "--no-playlist",
      "--quiet",
      "-f",
      "bv[height<=1080]+ba/b[height<=1080]",
      "-S",
      "ext",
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
  );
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
