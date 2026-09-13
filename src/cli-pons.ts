import { scanPons } from "./chains/pons-monitor.js";
import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { assertUnitOperational } from "./kernel/unit-state.js";
import { putSourceSnapshot } from "./kernel/snapshots.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

try {
  const args = process.argv.slice(2);
  if (args[0] !== "scan") throw new Error("usage: npm run pons -- scan [--from <block>] [--to <block>] [--record]");
  const options: { fromBlock?: number; toBlock?: number } = {};
  const seen = new Set<string>();
  let record = false;
  for (let i = 1; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new Error("duplicate option");
    seen.add(flag);
    if (flag === "--record") { record = true; continue; }
    if (!["--from", "--to"].includes(flag) || !/^\d+$/.test(args[i + 1] ?? "")) throw new Error("invalid Pons scan option");
    options[flag === "--from" ? "fromBlock" : "toBlock"] = Number(args[++i]);
  }
  assertRuntimeDatabaseReady();
  assertUnitOperational("markets");
  const result = await scanPons(options);
  assertUnitOperational("markets");
  const snapshot = record ? putSourceSnapshot("pons:4663:v2", result, result.schemaVersion) : undefined;
  console.log(JSON.stringify({ ...result, ...(snapshot ? { snapshotId: snapshot.id, snapshotSha256: snapshot.sha256 } : {}) }, null, 2));
} catch (error) {
  console.error("Pons scan failed:", safeErrorMessage(error));
  process.exitCode = 1;
}
