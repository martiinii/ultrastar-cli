import { lstatSync, renameSync } from "node:fs";
import { lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

export type Song = { usdbId: number; artist: string; title: string };
export const resolutions = [480, 720, 1080, 1440, 2160] as const;
export type Layout = { saveDir: string; template: string };
export type Settings = Layout & { resolution: number; concurrency: number };
export const defaults: Settings = {
  saveDir: "./songs",
  template: "{{artist}} - {{title}}",
  resolution: 1080,
  concurrency: 4,
};

export class InvalidSetting extends Error {}

function render(template: string, song: Song) {
  if (template.includes("\\") || /^[a-z]:/i.test(template)) {
    throw new InvalidSetting("Use a relative template with / between directories.");
  }
  return template.split("/").map((part) => {
    const variable = /\{\{(artist|title|usdbId)\}\}/g;
    if (/[{}]/.test(part.replace(variable, ""))) {
      throw new InvalidSetting("Use only {{artist}}, {{title}} and {{usdbId}} in the template.");
    }
    const value = part.replace(variable, (_, key: keyof Song) => String(song[key]));
    // Apply the original naming rules to each segment, including substituted metadata.
    const name = value
      .replace(/[\\/:"*?<>|\p{Cc}]+/gu, " ")
      .replace(/\s+/g, " ")
      .replace(/\./g, "")
      .trim();
    if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
      throw new InvalidSetting("Empty, dot and reserved directory names are not allowed.");
    }
    return name;
  });
}

export function destination(settings: Layout, song: Song) {
  if (!settings.saveDir.trim() || settings.saveDir.includes("\0")) {
    throw new InvalidSetting("Choose a nonempty save directory.");
  }
  return resolve(settings.saveDir, ...render(settings.template, song));
}

export type ConfirmOverwrite = (path: string, signal: AbortSignal) => Promise<boolean>;
export class Skipped extends Error {}
const managed = ["video.mp4", "cover.jpg", "song.txt"];

function inspect(path: string) {
  const folder = lstatSync(path, { throwIfNoEntry: false });
  if (!folder) return;
  if (!folder.isDirectory()) throw new Error(`Unsafe destination: ${path}`);
  const files = managed.map((name) => {
    const file = lstatSync(join(path, name), { throwIfNoEntry: false });
    if (file && !file.isFile()) throw new Error(`Cannot replace ${name} in ${path}`);
    return file && [file.ino, file.size, file.ctimeMs];
  });
  return JSON.stringify([folder.dev, folder.ino, folder.ctimeMs, files]);
}

// Replace only the files we own. Keep originals on the same filesystem until all moves succeed.
function replaceFiles(stage: string, path: string) {
  const undo: Array<() => void> = [];
  function move(from: string, to: string) {
    if (!lstatSync(from, { throwIfNoEntry: false })) return;
    renameSync(from, to);
    undo.push(() => renameSync(to, from));
  }
  try {
    for (const name of managed) {
      const current = join(path, name);
      move(current, join(stage, `previous-${name}`));
      move(join(stage, name), current);
    }
  } catch (error) {
    for (const restore of undo.reverse()) {
      try {
        restore();
      } catch {
        throw new RecoveryRequired(`Restore interrupted. Keep the backup in ${stage}`);
      }
    }
    throw error;
  }
}
class RecoveryRequired extends Error {}

export async function writePackage(
  settings: Layout,
  song: Song,
  signal: AbortSignal,
  assemble: (stage: string) => Promise<void>,
  confirm?: ConfirmOverwrite,
) {
  const path = destination(settings, song);
  const root = resolve(settings.saveDir);
  signal.throwIfAborted();
  await mkdir(root, { recursive: true });
  let parent = root;
  for (const segment of relative(root, dirname(path)).split(/[\\/]/).filter(Boolean)) {
    parent = join(parent, segment);
    await mkdir(parent, { recursive: true });
    if (!(await lstat(parent)).isDirectory())
      throw new Error(`Unsafe library directory: ${parent}`);
  }
  const original = inspect(path);
  if (original) {
    if (!confirm) throw new Error(`Already exists: ${path}. Confirm replacement interactively.`);
    const approved = await confirm(path, signal);
    signal.throwIfAborted();
    if (!approved) throw new Skipped(`Skipped existing package: ${path}`);
  }
  signal.throwIfAborted();
  const stage = await mkdtemp(join(parent, ".ultrastar-"));
  let cleanup = true;
  try {
    await assemble(stage);
    signal.throwIfAborted();
    if (inspect(path) !== original)
      throw new Error(`Destination changed during download: ${path}. Retry.`);
    if (original) replaceFiles(stage, path);
    else {
      renameSync(stage, path);
      cleanup = false;
    }
    return path;
  } catch (error) {
    if (error instanceof RecoveryRequired) cleanup = false;
    throw error;
  } finally {
    if (cleanup) await rm(stage, { recursive: true, force: true });
  }
}
