import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { listAutonomyRuns, runAutonomy } from "./kernel/autonomy.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

async function main() {
  assertRuntimeDatabaseReady();
  const [command, ...args] = process.argv.slice(2);
  if (command === "list" && args.length === 0) {
    for (const run of listAutonomyRuns()) console.log(`${run.startedAt} ${run.id} ${run.status} ${run.action} ${run.unitId ?? "none"} ${run.verdict}`);
    return;
  }
  if (command === "once" && (args.length === 0 || (args.length === 2 && args[0] === "--key"))) {
    const key = args[1] ?? `autonomy:${new Date().toISOString().slice(0, 10)}`;
    const run = await runAutonomy(key);
    console.log(JSON.stringify(run, null, 2));
    return;
  }
  throw new Error("usage: npm run autonomy -- once [--key unique-key] | list");
}

main().catch((error) => { console.error("autonomy:", safeErrorMessage(error)); process.exit(1); });
