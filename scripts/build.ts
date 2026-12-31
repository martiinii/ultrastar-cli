import { chmod, copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const targets = ["linux-x64", "darwin-x64", "darwin-arm64", "win32-x64"];
const target = `${process.platform}-${process.arch}`;
if (!targets.includes(target)) throw new Error(`Unsupported build host: ${target}`);

const tag = process.env.RELEASE_TAG;
if (tag && !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Expected a stable vX.Y.Z release tag.");
const version = tag ? tag.slice(1) : "0.0.0-local";
const repository = process.env.GITHUB_REPOSITORY ?? "martiinii/ultrastar-cli";
const common = {
  version,
  license: "MIT",
  repository: { type: "git", url: `git+https://github.com/${repository}.git` },
};

const platform = "dist/platform";
const launcher = "dist/launcher";
for (const dir of [platform, launcher]) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await copyFile("LICENSE.md", join(dir, "LICENSE.md"));
}

const outfile = join(platform, process.platform === "win32" ? "ultrastar.exe" : "ultrastar");
await Bun.build({
  entrypoints: ["src/main.ts"],
  compile: { outfile, autoloadDotenv: false, autoloadBunfig: false },
  minify: true,
  define: { "process.env.OPENTUI_LIBC": '"glibc"', "process.env.NODE_ENV": '"production"' },
});
await chmod(outfile, 0o755);
await Bun.write(
  join(platform, "package.json"),
  JSON.stringify(
    {
      ...common,
      name: `ultrastar-${target}`,
      os: [process.platform],
      cpu: [process.arch],
      ...(process.platform === "linux" && { libc: ["glibc"] }),
    },
    null,
    2,
  ),
);

await copyFile("scripts/launcher.cjs", join(launcher, "launcher.cjs"));
await copyFile("README.md", join(launcher, "README.md"));
await Bun.write(
  join(launcher, "package.json"),
  JSON.stringify(
    {
      ...common,
      name: "ultrastar",
      description: "Search USDB and assemble UltraStar song packages",
      bin: { ultrastar: "launcher.cjs" },
      engines: { node: ">=22" },
      optionalDependencies: Object.fromEntries(
        targets.map((name) => [`ultrastar-${name}`, version]),
      ),
    },
    null,
    2,
  ),
);
