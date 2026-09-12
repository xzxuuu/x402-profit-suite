import { mkdirSync, appendFileSync } from "node:fs";
import { arbScan } from "./services/arb-scan.js";
import { signalPack } from "./services/signal-pack.js";

// Paper-scan logger: snapshots arb-scan + signal-pack on a schedule, appends to
// data/scans.jsonl. Builds the Markets desk track record that future edge
// claims must beat. Read-only, spends nothing. Run via cron or Railway cron:
//   npm run scanlog
const TOKENS = (process.env.SCAN_TOKENS ?? "bitcoin,ethereum,solana").split(",");
const SIZE = Number(process.env.SCAN_SIZE ?? 5);

async function main() {
  const entry: any = { ts: new Date().toISOString(), sizeUsdc: SIZE, arb: null, signals: null };
  try {
    entry.arb = await arbScan(TOKENS.join(","), SIZE);
  } catch (e) {
    entry.arbError = (e as Error).message.slice(0, 120);
  }
  try {
    entry.signals = await signalPack(TOKENS.join(","));
  } catch (e) {
    entry.signalsError = (e as Error).message.slice(0, 120);
  }
  mkdirSync("data", { recursive: true });
  appendFileSync("data/scans.jsonl", JSON.stringify(entry) + "\n");
  const watch = (entry.arb?.rows ?? []).filter((r: any) => r.verdict === "WATCH-paper-only").length;
  console.log(`scanlog ts=${entry.ts} watchFlags=${watch} signalRows=${(entry.signals?.rows ?? []).length}`);
}

main().catch((e) => {
  console.error("scanlog error:", (e as Error).message);
  process.exit(1);
});
