import { loadLedger } from "./ledger.js";
import { spiralSize } from "./identity.js";
import { listRecords, newRecordId, putRecord, updateRecord } from "./kernel/records.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

// Markets desk: paper-only sizing, filters, and experiments. No wallet or
// exchange writer exists in this unit.
export const MEME_RULES = {
  sleeveCapPctOfMarkets: 10,
  maxPositionUsdc: 3,
  minLiquidityUsdc: 35_000,
  minVolumeMultiple: 10,
  timeExitHours: 24,
  maxLeverage: 2,
};

export interface MemeGate { pass: boolean; reasons: string[] }

export function memeCheck(asset: string, sizeUsdc: number, liquidityUsdc: number, volume24h: number, leverage = 1): MemeGate {
  const reasons: string[] = [];
  if (sizeUsdc > MEME_RULES.maxPositionUsdc) reasons.push(`size $${sizeUsdc} > $${MEME_RULES.maxPositionUsdc} meme max`);
  if (liquidityUsdc < MEME_RULES.minLiquidityUsdc) reasons.push(`liquidity $${liquidityUsdc} < $${MEME_RULES.minLiquidityUsdc}`);
  if (volume24h < MEME_RULES.minVolumeMultiple * sizeUsdc) reasons.push(`volume $${volume24h} < ${MEME_RULES.minVolumeMultiple}x size`);
  if (leverage > MEME_RULES.maxLeverage) reasons.push(`leverage ${leverage}x > ${MEME_RULES.maxLeverage}x max`);
  if (!/^[a-z0-9-]+$/i.test(asset)) reasons.push("bad asset id");
  return { pass: reasons.length === 0, reasons };
}

/** Spiral ticket suggestion from closed-trade history (ignores flat closes). */
export function spiralTicketSize(baseRisk: number): { size: number; wins: number; losses: number } {
  const trades = loadLedger().trades;
  const wins = trades.filter((t) => t.pnl > 0).length;
  const losses = trades.filter((t) => t.pnl < 0).length;
  return { size: Math.round(spiralSize(baseRisk, wins, losses) * 100) / 100, wins, losses };
}

export interface Experiment { id: string; thesis: string; invalidation: string; maxLossUsdc: number; openedAt: string; status: "open" | "won" | "lost" | "invalidated"; closedAt?: string }
const COLLECTION = "experiments";

export function loadExperiments(): Experiment[] {
  return listRecords<Experiment>(COLLECTION).map((record) => record.value);
}

export function openExperiment(thesis: string, invalidation: string, maxLossUsdc: number): Experiment {
  if (!thesis || !invalidation) throw new Error("thesis + invalidation required");
  if (!(maxLossUsdc > 0 && maxLossUsdc <= 25)) throw new Error("maxLoss 0–25");
  const exp: Experiment = { id: newRecordId("exp"), thesis, invalidation, maxLossUsdc, openedAt: new Date().toISOString(), status: "open" };
  putRecord(COLLECTION, exp.id, exp);
  return exp;
}

export function closeExperiment(id: string, outcome: string): Experiment {
  const current = loadExperiments().find((experiment) => experiment.id === id && experiment.status === "open");
  if (!current) throw new Error(`no open experiment ${id}`);
  if (!["won", "lost", "invalidated"].includes(outcome)) throw new Error("outcome: won|lost|invalidated");
  return updateRecord<Experiment>(COLLECTION, id, (experiment) => ({ ...experiment, status: outcome as Experiment["status"], closedAt: new Date().toISOString() })).value;
}

export function getExperiment(id: string): Experiment | undefined {
  return loadExperiments().find((experiment) => experiment.id === id);
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "plan") {
    const e = openExperiment(a[0] ?? "", a[1] ?? "", Number(a[2] ?? 0));
    console.log(`experiment ${e.id} OPEN maxLoss=$${e.maxLossUsdc}\n  thesis: ${e.thesis}\n  invalidation: ${e.invalidation}`);
  } else if (cmd === "close-exp") {
    const e = closeExperiment(a[0] ?? "", (a[1] ?? "") as Experiment["status"]);
    console.log(`experiment ${e.id} ${e.status}`);
  } else if (cmd === "list") {
    for (const e of loadExperiments()) console.log(`${e.status.toUpperCase()} ${e.id} maxLoss=$${e.maxLossUsdc} :: ${e.thesis.slice(0, 80)}`);
  } else if (cmd === "size") {
    const s = spiralTicketSize(Number(a[0] ?? 5));
    console.log(`spiral ticket: $${s.size} (wins=${s.wins}, losses=${s.losses})`);
  } else {
    console.log("usage: npm run desk -- plan <thesis> <invalidation> <maxLoss> | close-exp <id> <won|lost|invalidated> | list | size [baseRisk]");
  }
}

const isMain = process.argv[1]?.endsWith("markets.ts");
if (isMain) main().catch((e) => {
  console.error("desk error:", safeErrorMessage(e));
  process.exit(1);
});
