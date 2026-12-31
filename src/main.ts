import { application } from "./app.ts";
import { cli, help } from "./cli.ts";
import { openStore } from "./store.ts";
import { createCatalog } from "./usdb.ts";

async function main(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return 0;
  }
  if (!args.length && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    console.error(help);
    return 2;
  }
  const store = openStore();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  try {
    const app = application(store, createCatalog(store));
    if (args.length) return await cli(app, args, controller.signal);
    const { interactive } = await import("./tui.tsx");
    await interactive(app, controller.signal);
    return 0;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    store.close();
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "UltraStar CLI failed to start.");
  process.exitCode = 1;
}
