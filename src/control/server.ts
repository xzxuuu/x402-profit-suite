import { createOpsApp } from "./app.js";
import { assertRuntimeDatabaseReady, getDatabase } from "../kernel/database.js";
import { applyReviewedReceiptBundle } from "../kernel/reviewed-receipts.js";
import { ensureProductCatalog } from "../kernel/catalog.js";

const writeMode = process.argv.includes("--write-mode");
const port = Number(process.env.OPS_PORT ?? 8403);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("OPS_PORT must be an integer between 1 and 65535");
assertRuntimeDatabaseReady();
applyReviewedReceiptBundle(getDatabase());
ensureProductCatalog();
createOpsApp({ writeMode, port }).listen(port, "127.0.0.1", () => {
  console.log(`[ops] local console listening on http://127.0.0.1:${port} mode=${writeMode ? "write" : "read-only"}`);
});
