import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync } from "node:fs";
import { BUDGETS } from "./config.js";

export const UNITS = [
  "holdco", "payments", "data", "freelance", "markets", "treasury", "bounties", "growth", "labs",
] as const;
export type Unit = (typeof UNITS)[number] | string;

export interface UnitBooks { spent: number; earned: number }

export interface LedgerState {
  startedAt: string;
  startingCapital: number;
  opsSpent: number;
  x402Spent: number;
  tradingPnl: number;
  sellerEarned: number;
  bountyEarned: number;
  freelanceEarned: number;
  units: Record<string, UnitBooks>;
  trades: { ts: string; symbol: string; side: string; sizeUsdc: number; pnl: number; note: string }[];
  spends: { ts: string; bucket: string; amount: number; note: string; unit: string }[];
  earns: { ts: string; source: string; amount: number; note: string; unit: string }[];
  halted: boolean;
  haltReason?: string;
}

const LEDGER_PATH = new URL("../data/ledger.json", import.meta.url);
const LOG_PATH = new URL("../data/pnl.log", import.meta.url);
// Railway volume mounts shadow build-time files: seed live state from the
// repo copy on first boot so history survives across deploys.
const SEED_PATH = new URL("../data-seed/ledger.json", import.meta.url);

export interface LedgerStorage {
  ledgerPath?: URL;
  logPath?: URL;
  seedPath?: URL;
}

function ensureDataDir(ledgerPath: URL = LEDGER_PATH) {
  const dir = new URL("./", ledgerPath);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {}
}

// Units are derived-only: rebuilt from entries on every load so the persisted
// cache can never disagree with the event log (Codex round-2 #17).
export function reconcile(s: LedgerState): LedgerState {
  if (!s.units) s.units = {};
  for (const e of [...(s.spends ?? []), ...(s.earns ?? [])]) {
    if (!(e as any).unit) (e as any).unit = "holdco";
  }
  const rebuilt: Record<string, UnitBooks> = {};
  for (const e of s.spends ?? []) {
    const u = (e as any).unit as string;
    rebuilt[u] ??= { spent: 0, earned: 0 };
    rebuilt[u].spent = round(rebuilt[u].spent + e.amount);
  }
  for (const e of s.earns ?? []) {
    const u = (e as any).unit as string;
    rebuilt[u] ??= { spent: 0, earned: 0 };
    rebuilt[u].earned = round(rebuilt[u].earned + e.amount);
  }
  s.units = rebuilt;
  return s;
}

export function loadLedger(storage: LedgerStorage = {}): LedgerState {
  const ledgerPath = storage.ledgerPath ?? LEDGER_PATH;
  const seedPath = storage.seedPath ?? SEED_PATH;
  ensureDataDir(ledgerPath);
  if (!existsSync(ledgerPath)) {
    // First boot: parse seed (or fresh init) IN MEMORY, reconcile, then persist
    // exactly once through the atomic writer. No raw-seed file is ever written,
    // and a failed first persist throws (fail closed) rather than claiming a
    // repaired state that never landed (Codex round-3).
    let s: LedgerState;
    if (existsSync(seedPath)) {
      s = JSON.parse(readFileSync(seedPath, "utf-8")) as LedgerState;
    } else {
      s = {
        startedAt: new Date().toISOString(),
        startingCapital: 100,
        opsSpent: 0,
        x402Spent: 0,
        tradingPnl: 0,
        sellerEarned: 0,
        bountyEarned: 0,
        freelanceEarned: 0,
        trades: [],
        spends: [],
        earns: [],
        units: {},
        halted: false,
      };
    }
    reconcile(s);
    atomicWriteState(s, ledgerPath);
    return s;
  }
  const s = JSON.parse(readFileSync(ledgerPath, "utf-8")) as LedgerState;
  reconcile(s);
  // Persist the reconciled cache atomically: raw-file consumers (and the seed
  // path on other boots) must never observe stale units (Codex round-2 #17).
  // Failures here are loud: a silently stale cache is worse than a crash.
  atomicWriteState(s, ledgerPath);
  return s;
}

function bookUnit(s: LedgerState, unit: string, spent: number, earned: number) {
  const u = UNITS.includes(unit as any) ? unit : "holdco";
  const b = s.units[u] ?? { spent: 0, earned: 0 };
  b.spent = round(b.spent + spent);
  b.earned = round(b.earned + earned);
  s.units[u] = b;
}

export function isValidUnit(u: string): boolean {
  return (UNITS as readonly string[]).includes(u);
}

function assertMoney(amount: number, what: string) {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`${what} must be a finite nonnegative number (got ${amount})`);
  }
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-9) {
    throw new Error(`${what} must have at most 2 decimals (got ${amount})`);
  }
}

export function atomicWriteState(s: LedgerState, ledgerPath: URL = LEDGER_PATH) {
  // Crash-atomic ledger replace: write tmp in same dir, flush, rename.
  const tmp = ledgerPath.toString().replace(/\.json$/, ".tmp.json");
  const tmpPath = new URL(tmp);
  writeFileSync(tmpPath, JSON.stringify(s, null, 2));
  renameSync(tmpPath, ledgerPath);
}

function save(s: LedgerState, storage: LedgerStorage = {}) {
  const ledgerPath = storage.ledgerPath ?? LEDGER_PATH;
  const logPath = storage.logPath ?? LOG_PATH;
  atomicWriteState(s, ledgerPath);
  try {
    appendFileSync(logPath, `${new Date().toISOString()} ${JSON.stringify(summary(s))}\n`);
  } catch (e) {
    console.error("[ledger] FATAL: state saved but audit log append failed:", (e as Error).message);
  }
}

export function summary(s: LedgerState) {
  const spent = s.opsSpent + s.x402Spent;
  const earned = s.sellerEarned + s.bountyEarned + s.freelanceEarned;
  const equity = s.startingCapital - spent + earned + s.tradingPnl;
  const units: Record<string, { spent: number; earned: number; pnl: number }> = {};
  for (const [u, b] of Object.entries(s.units ?? {})) {
    units[u] = { spent: b.spent, earned: b.earned, pnl: round(b.earned - b.spent) };
  }
  return { equity: round(equity), spent: round(spent), earned: round(earned), tradingPnl: round(s.tradingPnl), halted: s.halted, units };
}

/** Risk governor: one view over every guard. Halt latency target: < 1 call. */
export function riskStatus() {
  const s = loadLedger();
  return {
    halted: s.halted,
    haltReason: s.haltReason ?? null,
    daySpend: round(daySpend(s)),
    dayCap: BUDGETS.maxDaySpend,
    maxTx: BUDGETS.maxTxUsdc,
    tradingPnl: s.tradingPnl,
    equity: summary(s).equity,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);

export function daySpend(s: LedgerState): number {
  const t = today();
  return s.spends.filter((x) => x.ts.startsWith(t)).reduce((a, b) => a + b.amount, 0);
}

/** Global guard: per-tx cap + daily cap + halt flag. */
export function canSpend(s: LedgerState, amount: number): { ok: boolean; reason?: string } {
  if (s.halted) return { ok: false, reason: `HALTED: ${s.haltReason ?? "stop hit"}` };
  if (amount > BUDGETS.maxTxUsdc) return { ok: false, reason: `tx $${amount} > MAX_TX $${BUDGETS.maxTxUsdc}` };
  if (daySpend(s) + amount > BUDGETS.maxDaySpend)
    return { ok: false, reason: `daily cap $${BUDGETS.maxDaySpend} would be exceeded` };
  return { ok: true };
}

export function recordSpend(bucket: "ops" | "x402", amount: number, note: string, unit: string = "holdco"): LedgerState {
  if (bucket !== "ops" && bucket !== "x402") throw new Error(`bucket must be ops|x402 (got ${bucket})`);
  assertMoney(amount, "spend amount");
  if (!isValidUnit(unit)) throw new Error(`unknown unit ${JSON.stringify(unit)} (want one of: ${UNITS.join(", ")})`);
  const s = loadLedger();
  const chk = canSpend(s, amount);
  if (!chk.ok) throw new Error(chk.reason);
  if (bucket === "ops") s.opsSpent = round(s.opsSpent + amount);
  else s.x402Spent = round(s.x402Spent + amount);
  s.spends.push({ ts: new Date().toISOString(), bucket, amount, note, unit });
  bookUnit(s, unit, amount, 0);
  save(s);
  return s;
}

export function recordEarn(source: "seller" | "bounty" | "freelance", amount: number, note: string, unit: string = "holdco"): LedgerState {
  if (source !== "seller" && source !== "bounty" && source !== "freelance") throw new Error(`source must be seller|bounty|freelance (got ${source})`);
  assertMoney(amount, "earn amount");
  if (!isValidUnit(unit)) throw new Error(`unknown unit ${JSON.stringify(unit)} (want one of: ${UNITS.join(", ")})`);
  const s = loadLedger();
  if (source === "seller") s.sellerEarned = round(s.sellerEarned + amount);
  if (source === "bounty") s.bountyEarned = round(s.bountyEarned + amount);
  if (source === "freelance") s.freelanceEarned = round(s.freelanceEarned + amount);
  s.earns.push({ ts: new Date().toISOString(), source, amount, note, unit });
  bookUnit(s, unit, 0, amount);
  save(s);
  return s;
}

/** Trader guard: max % of bankroll per position + daily/weekly stops. */
export function canTrade(s: LedgerState, sizeUsdc: number): { ok: boolean; reason?: string } {
  if (s.halted) return { ok: false, reason: `HALTED: ${s.haltReason}` };
  const maxSize = (BUDGETS.tradingBankroll * BUDGETS.maxTradeRiskPct) / 100;
  if (sizeUsdc > maxSize) return { ok: false, reason: `size $${sizeUsdc} > ${BUDGETS.maxTradeRiskPct}% of $${BUDGETS.tradingBankroll} = $${maxSize}` };
  const dayLoss = s.trades.filter((t) => t.ts.startsWith(today())).reduce((a, b) => a + b.pnl, 0);
  if (-dayLoss >= (BUDGETS.tradingBankroll * BUDGETS.dailyStopPct) / 100)
    return halt(s, `daily stop -${BUDGETS.dailyStopPct}% hit`), { ok: false, reason: "daily stop — trading halted" };
  if (-s.tradingPnl >= (BUDGETS.tradingBankroll * BUDGETS.weeklyStopPct) / 100)
    return halt(s, `weekly stop -${BUDGETS.weeklyStopPct}% hit`), { ok: false, reason: "weekly stop — trading halted" };
  return { ok: true };
}

export function recordTrade(symbol: string, side: string, sizeUsdc: number, pnl: number, note: string): LedgerState {
  const s = loadLedger();
  s.trades.push({ ts: new Date().toISOString(), symbol, side, sizeUsdc, pnl: round(pnl), note });
  s.tradingPnl = round(s.tradingPnl + pnl);
  // re-check stops after recording
  canTrade(s, 0.01);
  save(loadLedgerPatch(s));
  return loadLedger();
}

// canTrade may halt via side-effect on a stale copy; reload before save
function loadLedgerPatch(s: LedgerState): LedgerState {
  const cur = loadLedger();
  cur.trades = s.trades;
  cur.tradingPnl = s.tradingPnl;
  // evaluate stops on merged state
  const dayLoss = cur.trades.filter((t) => t.ts.startsWith(today())).reduce((a, b) => a + b.pnl, 0);
  if (-dayLoss >= (cur.startingCapital * 0 + (BUDGETS.tradingBankroll * BUDGETS.dailyStopPct) / 100)) {
    cur.halted = true;
    cur.haltReason = `daily stop -${BUDGETS.dailyStopPct}% hit`;
  }
  if (-cur.tradingPnl >= (BUDGETS.tradingBankroll * BUDGETS.weeklyStopPct) / 100) {
    cur.halted = true;
    cur.haltReason = `weekly stop -${BUDGETS.weeklyStopPct}% hit`;
  }
  return cur;
}

function halt(s: LedgerState, reason: string) {
  const cur = loadLedger();
  cur.halted = true;
  cur.haltReason = reason;
  save(cur);
}

export function unhalt(): LedgerState {
  const s = loadLedger();
  s.halted = false;
  delete s.haltReason;
  save(s);
  return s;
}
