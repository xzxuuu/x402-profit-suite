import path from "node:path";
import { migrateDirectory } from "./kernel/migration.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

function valueAfter(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

try {
  const source = path.resolve(valueAfter("--source") ?? "data");
  const database = path.resolve(valueAfter("--db") ?? process.env.HOLDCO_DB_PATH ?? path.join(source, "holdco.sqlite"));
  const result = migrateDirectory(source, database);
  console.log(`db migration ${result.status}: ${result.importId} source=${result.sourceHash.slice(0, 12)}…`);
  console.log(JSON.stringify(result.counts));
} catch (error) {
  console.error("db migration failed:", safeErrorMessage(error));
  process.exit(1);
}
