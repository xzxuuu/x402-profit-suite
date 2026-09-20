import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { revenuePipelineDayKey, runRevenuePipeline } from "./kernel/revenue-pipeline.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

async function main() {
  assertRuntimeDatabaseReady();
  const [command, ...args] = process.argv.slice(2);
  if (command === "once" && args.length === 0) {
    const day = revenuePipelineDayKey();
    const result = await runRevenuePipeline(`scheduled:${day}`);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  throw new Error("usage: npm run pipeline -- once");
}

main().catch((error) => { console.error("revenue pipeline:", safeErrorMessage(error)); process.exit(1); });
