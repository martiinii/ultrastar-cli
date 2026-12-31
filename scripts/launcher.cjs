#!/usr/bin/env node
const { spawn } = require("node:child_process");
const { dirname, join } = require("node:path");
const { optionalDependencies } = require("./package.json");

const target = `ultrastar-${process.platform}-${process.arch}`;
const fallback = "From a source checkout, run bun install and bun start with Bun 1.5.";
const musl = process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime;
if (!Object.hasOwn(optionalDependencies, target) || musl) {
  console.error(`Unsupported platform: ${target}${musl ? " (non-glibc)" : ""}. ${fallback}`);
  process.exit(1);
}

let manifest;
try {
  manifest = require.resolve(`${target}/package.json`);
} catch {
  console.error(`Missing ${target}. Reinstall ultrastar with optional dependencies. ${fallback}`);
  process.exit(1);
}
if (require(manifest).version !== optionalDependencies[target]) {
  console.error(`Wrong ${target} version. Reinstall ultrastar with optional dependencies.`);
  process.exit(1);
}
const binary = process.platform === "win32" ? "ultrastar.exe" : "ultrastar";
const child = spawn(join(dirname(manifest), binary), process.argv.slice(2), { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(`Cannot run ${target}: ${error.message}. ${fallback}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
});
