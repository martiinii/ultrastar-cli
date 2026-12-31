import { lstat, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

export type Song = { usdbId: number; artist: string; title: string };
export type Settings = { saveDir: string; template: string };
export const defaults: Settings = { saveDir: "./songs", template: "{{artist}} - {{title}}" };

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

export function destination(settings: Settings, song: Song) {
  if (!settings.saveDir.trim() || settings.saveDir.includes("\0")) {
    throw new InvalidSetting("Choose a nonempty save directory.");
  }
  return resolve(settings.saveDir, ...render(settings.template, song));
}

async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function writePackage(
  settings: Settings,
  song: Song,
  signal: AbortSignal,
  assemble: (stage: string) => Promise<void>,
) {
  const path = destination(settings, song);
  const root = resolve(settings.saveDir);
  signal.throwIfAborted();
  await mkdir(root, { recursive: true });
  let parent = root;
  for (const segment of relative(root, dirname(path)).split(/[\\/]/).filter(Boolean)) {
    parent = join(parent, segment);
    if (!(await entry(parent))) await mkdir(parent, { recursive: true });
    if (!(await lstat(parent)).isDirectory())
      throw new Error(`Unsafe library directory: ${parent}`);
  }
  async function checkConflict() {
    if (await entry(path)) throw new Error(`Already exists: ${path}. Choose a different template.`);
  }
  await checkConflict();
  const stage = await mkdtemp(join(parent, ".ultrastar-"));
  let committed = false;
  try {
    await assemble(stage);
    await checkConflict();
    signal.throwIfAborted();
    await rename(stage, path);
    committed = true;
    return path;
  } finally {
    if (!committed) await rm(stage, { recursive: true, force: true });
  }
}
