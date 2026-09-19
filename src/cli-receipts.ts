import { assertRuntimeDatabaseReady, getDatabase } from "./kernel/database.js";
import { applyReviewedReceiptBundle } from "./kernel/reviewed-receipts.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

try {
  const args = process.argv.slice(2);
  if (args.join(" ") !== "apply-reviewed --write-mode --confirm") throw new Error("usage: tsx src/cli-receipts.ts apply-reviewed --write-mode --confirm");
  assertRuntimeDatabaseReady();
  console.log(JSON.stringify(applyReviewedReceiptBundle(getDatabase()), null, 2));
} catch (error) {
  console.error("receipt handoff:", safeErrorMessage(error)); process.exit(1);
}
