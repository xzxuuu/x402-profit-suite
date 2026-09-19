import { assertRuntimeDatabaseReady, getDatabase } from "./kernel/database.js";
import { applyReviewedReceiptBundle } from "./kernel/reviewed-receipts.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import Database from "better-sqlite3";
import path from "node:path";
import { parseReceiptCommand } from "./kernel/receipt-command.js";
import { classifyRecordedReceipt } from "./kernel/receipt-review.js";
import { receiptReviewCandidates, earningFingerprint, exactAmount } from "./kernel/receipt-classifications.js";

try {
  const parsed = parseReceiptCommand(process.argv.slice(2));
  if (parsed.command === "list") {
    const db = new Database(process.env.HOLDCO_DB_PATH || path.resolve("data/holdco.sqlite"), {readonly: true, fileMustExist: true});
    try {
      const pending = receiptReviewCandidates(db).filter(row => row.reason !== null).sort((a, b) => b.earning.ts.localeCompare(a.earning.ts) || a.earning.id.localeCompare(b.earning.id));
      console.log(JSON.stringify({total: pending.length, limit: 20, items: pending.slice(0, 20).map(({earning, reason}) => ({earnId: earning.id, fingerprint: earningFingerprint(earning), amount: exactAmount(earning.amount_micros), currency: earning.currency, unitId: earning.unit, recordedAt: earning.ts, reason}))}, null, 2));
    } finally { db.close(); }
  } else if (parsed.command === "classify") {
    const { PAY_TO } = await import("./config.js");
    if (!/^0x[0-9a-fA-F]{40}$/.test(PAY_TO)) throw new Error("configured Base recipient is required");
    assertRuntimeDatabaseReady();
    console.log(JSON.stringify(await classifyRecordedReceipt(getDatabase(), parsed.input, PAY_TO), null, 2));
  } else {
    assertRuntimeDatabaseReady();
    console.log(JSON.stringify(applyReviewedReceiptBundle(getDatabase()), null, 2));
  }
} catch (error) {
  console.error("receipt handoff:", safeErrorMessage(error)); process.exit(1);
}
