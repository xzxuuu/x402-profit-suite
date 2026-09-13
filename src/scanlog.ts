import { arbScan } from "./services/arb-scan.js";
import { signalPack } from "./services/signal-pack.js";
import { putSourceSnapshot } from "./kernel/snapshots.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

// Paper-scan logger: snapshots arb-scan + signal-pack on a schedule, appends to
// the kernel. Builds the Markets desk track record that future edge
// claims must beat. Read-only, spends nothing. Run via cron or Railway cron:
//   npm run scanlog
const TOKENS = (process.env.SCAN_TOKENS ?? "bitcoin,ethereum,solana").split(",");
const SIZE = Number(process.env.SCAN_SIZE ?? 5);

async function main() {
  const entry: any = { ts: new Date().toISOString(), sizeUsdc: SIZE, arb: null, signals: null };
  try {
    entry.arb = await arbScan(TOKENS.join(","), SIZE);
  } catch (e) {
    entry.arbError = safeErrorMessage(e);
  }
  try {
    entry.signals = await signalPack(TOKENS.join(","));
  } catch (e) {
    entry.signalsError = safeErrorMessage(e);
  }
  const snapshot = putSourceSnapshot("market:scanlog", entry, "paper-scan-v1");
  const watch = (entry.arb?.rows ?? []).filter((r: any) => r.verdict === "WATCH-paper-only").length;
  console.log(`scanlog ts=${entry.ts} watchFlags=${watch} signalRows=${(entry.signals?.rows ?? []).length} snapshot=${snapshot.id}`);
}

main().catch((e) => {
  console.error("scanlog error:", safeErrorMessage(e));
  process.exit(1);
});
