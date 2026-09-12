import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadLedger } from "./ledger.js";
import { spiralSize } from "./identity.js";

// Markets desk hardening: spiral sizing + memecoin filters + defined experiments.
// - Core positions: size suggested by spiral state (wins widen, losses tighten).
// - Memecoin desk: separate sleeve, filters enforced in code, experiment required.
// - Aggressive sleeves allowed only as pre-declared experiments (≤2x majors).
export const MEME_RULES = {
  sleeveCapPctOfMarkets: 10, // memecoin desk ≤10% of Markets sleeve
  maxPositionUsdc: 3,
  minLiquidityUsdc: 35_000,
  minVolumeMultiple: 10, // 24h volume ≥ 10× size
  timeExitHours: 24,
  maxLeverage: 2, // majors only, experiment only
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

// Defined experiments: { id, thesis, invalidation, maxLossUsdc, status }
export interface Experiment { id: string; thesis: string; invalidation: string; maxLossUsdc: number; openedAt: string; status: "open" | "won" | "lost" | "invalidated"; closedAt?: string }
const EXP_PATH = new URL("../data/experiments.json", import.meta.url);

function loadExp(): Experiment[] {
  try {
    mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  } catch {}
  if (!existsSync(EXP_PATH)) {
    writeFileSync(EXP_PATH, "[]");
    return [];
  }
  return JSON.parse(readFileSync(EXP_PATH, "utf-8")) as Experiment[];
}
const saveExp = (e: Experiment[]) => writeFileSync(EXP_PATH, JSON.stringify(e, null, 2));

export function openExperiment(thesis: string, invalidation: string, maxLossUsdc: number): Experiment {
  if (!thesis || !invalidation) throw new Error("thesis + invalidation required");
  if (!(maxLossUsdc > 0 && maxLossUsdc <= 25)) throw new Error("maxLoss 0–25");
  const all = loadExp();
  const exp: Experiment = { id: `exp-${Date.now().toString(36)}`, thesis, invalidation, maxLossUsdc, openedAt: new Date().toISOString(), status: "open" };
  all.push(exp);
  saveExp(all);
  return exp;
}

export function closeExperiment(id: string, outcome: string): Experiment {
  const all = loadExp();
  const e = all.find((x) => x.id === id && x.status === "open");
  if (!e) throw new Error(`no open experiment ${id}`);
  if (!["won", "lost", "invalidated"].includes(outcome)) throw new Error("outcome: won|lost|invalidated");
  e.status = outcome as Experiment["status"];
  e.closedAt = new Date().toISOString();
  saveExp(all);
  return e;
}

export function getExperiment(id: string): Experiment | undefined {
  return loadExp().find((x) => x.id === id);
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
    for (const e of loadExp()) console.log(`${e.status.toUpperCase()} ${e.id} maxLoss=$${e.maxLossUsdc} :: ${e.thesis.slice(0, 80)}`);
  } else if (cmd === "size") {
    const s = spiralTicketSize(Number(a[0] ?? 5));
    console.log(`spiral ticket: $${s.size} (wins=${s.wins} losses=${s.losses})`);
  } else {
    console.log("usage: npm run desk -- plan <thesis> <invalidation> <maxLoss> | close-exp <id> <won|lost|invalidated> | list | size [baseRisk]");
  }
}

const isMain = process.argv[1]?.endsWith("markets.ts");
if (isMain) main().catch((e) => {
  console.error("desk error:", (e as Error).message);
  process.exit(1);
});
