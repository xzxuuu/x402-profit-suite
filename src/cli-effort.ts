import { assertRuntimeDatabaseReady, getDatabase } from "./kernel/database.js";
import { effortSnapshot, listEffort, recordEffort, voidEffort } from "./kernel/effort.js";
import { parseEffortCommand } from "./kernel/effort-command.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

try {
  const command = parseEffortCommand(process.argv.slice(2));
  assertRuntimeDatabaseReady();
  const db = getDatabase();
  if (command.command === "summary") {
    console.log(JSON.stringify(effortSnapshot(db), null, 2));
  } else if (command.command === "list") {
    const entries = listEffort(db);
    if (!entries.length) console.log("No effort entries recorded.");
    for (const entry of entries) console.log(`${entry.voided ? "VOIDED " : entry.reversesEntryId ? "VOID " : ""}${entry.workDate} ${entry.unitId} ${entry.minutes}m ${entry.category} ${entry.id}${entry.reversesEntryId ? ` reverses=${entry.reversesEntryId}` : ""}`);
    if (entries.length === 100) console.log("Showing latest 100 entries.");
  } else if (command.command === "void") {
    const result = voidEffort(command.entryId, command.key);
    console.log(`${result.inserted ? "voided" : "already-voided"} ${result.entry.reversesEntryId}`);
  } else {
    const result = recordEffort({unitId: command.unitId, minutes: command.minutes, workDate: command.workDate, category: command.category, idempotencyKey: command.key});
    console.log(`${result.inserted ? "recorded" : "already-recorded"} ${result.entry.unitId} ${result.entry.minutes}m ${result.entry.category} date=${result.entry.workDate}`);
  }
} catch (error) {
  console.error("effort command failed:", safeErrorMessage(error));
  process.exit(1);
}
