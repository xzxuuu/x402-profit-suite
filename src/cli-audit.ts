import { listAuditEvents } from "./kernel/audit.js";
import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const args = process.argv.slice(2);

function usage(): never {
  throw new Error("usage: npm run audit -- [list|json] [limit]");
}

try {
  const command = args[0] && !/^\d+$/.test(args[0]) ? args.shift() : "list";
  if (command !== "list" && command !== "json") usage();
  if (args.length > 1 || (args[0] && !/^\d+$/.test(args[0]))) usage();
  const limit = args[0] ? Number(args[0]) : 20;
  assertRuntimeDatabaseReady();
  const events = listAuditEvents(limit);
  if (command === "json") {
    console.log(JSON.stringify({ schemaVersion: "audit-summary-v1", events }, null, 2));
  } else if (!events.length) {
    console.log("No audit events recorded.");
  } else {
    for (const event of events) {
      console.log(event.createdAt + " " + event.unitId + " " + event.action + " outcome=" + event.outcome + " actor=" + event.actor);
    }
  }
} catch (error) {
  console.error("audit command failed:", safeErrorMessage(error));
  process.exit(1);
}
