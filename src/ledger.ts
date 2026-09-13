import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync } from "node:fs";
import { BUDGETS, PAY_TO } from "./config.js";
import { getDatabase, withWriteTransaction } from "./kernel/database.js";
import {
  journalIsBalanced,
  loadLedgerFromDatabase,
  recordEarnInDatabase,
  recordEarnMicrosInDatabase,
  recordSpendInDatabase,
  recordTradeInDatabase,
  roundMoney,
  setHaltedInDatabase,
} from "./kernel/accounting.js";
import { MICROS_PER_USDC, amountToMicros } from "./kernel/legacy.js";
import type { SqlDatabase } from "./kernel/database.js";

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

/** Compatibility-only JSON reconciliation for explicit legacy-file callers. */
export function reconcile(s: LedgerState): LedgerState {
  if (!s.units) s.units = {};
  for (const e of [...(s.spends ?? []), ...(s.earns ?? [])]) {
    if (!(e as any).unit) (e as any).unit = "holdco";
  }
  const rebuilt: Record<string, UnitBooks> = {};
  for (const e of s.spends ?? []) {
    const u = (e as any).unit as string;
    rebuilt[u] ??= { spent: 0, earned: 0 };
    rebuilt[u].spent = roundMoney(rebuilt[u].spent + e.amount);
  }
  for (const e of s.earns ?? []) {
    const u = (e as any).unit as string;
    rebuilt[u] ??= { spent: 0, earned: 0 };
    rebuilt[u].earned = roundMoney(rebuilt[u].earned + e.amount);
  }
  s.units = rebuilt;
  return s;
}

function loadLegacyLedger(storage: LedgerStorage): LedgerState {
  const ledgerPath = storage.ledgerPath ?? LEDGER_PATH;
  const seedPath = storage.seedPath ?? SEED_PATH;
  ensureDataDir(ledgerPath);
  if (!existsSync(ledgerPath)) {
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
  atomicWriteState(s, ledgerPath);
  return s;
}

export function loadLedger(storage: LedgerStorage = {}): LedgerState {
  if (storage.ledgerPath || storage.logPath || storage.seedPath) return loadLegacyLedger(storage);
  return loadLedgerFromDatabase(getDatabase());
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
  // Legacy compatibility writer: runtime mutations use SQLite transactions.
  const tmp = ledgerPath.toString().replace(/\.json$/, ".tmp.json");
  const tmpPath = new URL(tmp);
  writeFileSync(tmpPath, JSON.stringify(s, null, 2));
  renameSync(tmpPath, ledgerPath);
}

function saveLegacy(s: LedgerState, storage: LedgerStorage = {}) {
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
    units[u] = { spent: b.spent, earned: b.earned, pnl: roundMoney(b.earned - b.spent) };
  }
  return { equity: roundMoney(equity), spent: roundMoney(spent), earned: roundMoney(earned), tradingPnl: roundMoney(s.tradingPnl), halted: s.halted, units };
}

/** Risk governor: one view over every guard. */
export function riskStatus() {
  const s = loadLedger();
  return {
    halted: s.halted,
    haltReason: s.haltReason ?? null,
    daySpend: roundMoney(daySpend(s)),
    dayCap: BUDGETS.maxDaySpend,
    maxTx: BUDGETS.maxTxUsdc,
    tradingPnl: s.tradingPnl,
    equity: summary(s).equity,
  };
}

const today = () => new Date().toISOString().slice(0, 10);

export function daySpend(s: LedgerState): number {
  const t = today();
  return s.spends.filter((x) => x.ts.startsWith(t)).reduce((a, b) => a + b.amount, 0);
}

/** Global guard: per-tx cap + daily cap + halt flag. */
export function canSpend(s: LedgerState, amount: number): { ok: boolean; reason?: string } {
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, reason: "amount must be finite and nonnegative" };
  if (s.halted) return { ok: false, reason: `HALTED: ${s.haltReason ?? "stop hit"}` };
  if (amount > BUDGETS.maxTxUsdc) return { ok: false, reason: `tx $${amount} > MAX_TX $${BUDGETS.maxTxUsdc}` };
  if (daySpend(s) + amount > BUDGETS.maxDaySpend)
    return { ok: false, reason: `daily cap $${BUDGETS.maxDaySpend} would be exceeded` };
  return { ok: true };
}

export function canTrade(s: LedgerState, sizeUsdc: number): { ok: boolean; reason?: string } {
  const policy = tradePolicy(s, sizeUsdc);
  if (policy.ok) return policy;
  if (policy.haltReason) {
    try {
      withWriteTransaction((db) => setHaltedInDatabase(db, true, policy.haltReason));
    } catch {}
  }
  return { ok: false, reason: policy.reason };
}

function tradePolicy(s: LedgerState, sizeUsdc: number): { ok: true } | { ok: false; reason: string; haltReason?: string } {
  if (!Number.isFinite(sizeUsdc) || sizeUsdc < 0) return { ok: false, reason: "trade size must be finite and nonnegative" };
  if (s.halted) return { ok: false, reason: `HALTED: ${s.haltReason ?? "stop hit"}` };
  const maxSize = (BUDGETS.tradingBankroll * BUDGETS.maxTradeRiskPct) / 100;
  if (sizeUsdc > maxSize) return { ok: false, reason: `size $${sizeUsdc} > ${BUDGETS.maxTradeRiskPct}% of $${BUDGETS.tradingBankroll} = $${maxSize}` };
  const dayLoss = s.trades.filter((t) => t.ts.startsWith(today())).reduce((a, b) => a + b.pnl, 0);
  if (-dayLoss >= (BUDGETS.tradingBankroll * BUDGETS.dailyStopPct) / 100) return { ok: false, reason: "daily stop — trading halted", haltReason: `daily stop -${BUDGETS.dailyStopPct}% hit` };
  if (-s.tradingPnl >= (BUDGETS.tradingBankroll * BUDGETS.weeklyStopPct) / 100) return { ok: false, reason: "weekly stop — trading halted", haltReason: `weekly stop -${BUDGETS.weeklyStopPct}% hit` };
  return { ok: true };
}

export function isValidUnit(u: string): boolean {
  const canonical = u === "bounties" ? "security" : u;
  return canonical === "holdco" || (UNITS as readonly string[]).includes(canonical);
}

function canonicalUnit(u: string): string {
  return u === "bounties" ? "security" : u;
}

function usesDatabase(storage?: LedgerStorage): boolean {
  return !storage || (!storage.ledgerPath && !storage.logPath && !storage.seedPath);
}

export function recordSpend(bucket: "ops" | "x402", amount: number, note: string, unit: string = "holdco"): LedgerState {
  if (bucket !== "ops" && bucket !== "x402") throw new Error(`bucket must be ops|x402 (got ${bucket})`);
  assertMoney(amount, "spend amount");
  if (!isValidUnit(unit)) throw new Error(`unknown unit ${JSON.stringify(unit)} (want one of: ${UNITS.join(", ")})`);
  unit = canonicalUnit(unit);
  if (!usesDatabase()) {
    const s = loadLegacyLedger({});
    const chk = canSpend(s, amount);
    if (!chk.ok) throw new Error(chk.reason);
    if (bucket === "ops") s.opsSpent = roundMoney(s.opsSpent + amount);
    else s.x402Spent = roundMoney(s.x402Spent + amount);
    s.spends.push({ ts: new Date().toISOString(), bucket, amount, note, unit });
    const book = s.units[unit] ??= { spent: 0, earned: 0 };
    book.spent = roundMoney(book.spent + amount);
    saveLegacy(s);
    return s;
  }
  return withWriteTransaction((db) => {
    const current = loadLedgerFromDatabase(db);
    const chk = canSpend(current, amount);
    if (!chk.ok) throw new Error(chk.reason);
    return recordSpendInDatabase(db, bucket, amount, note, unit);
  });
}

export function recordEarn(source: "seller" | "bounty" | "freelance", amount: number, note: string, unit: string = "holdco", externalRef?: string): LedgerState {
  if (source !== "seller" && source !== "bounty" && source !== "freelance") throw new Error(`source must be seller|bounty|freelance (got ${source})`);
  assertMoney(amount, "earn amount");
  if (!isValidUnit(unit)) throw new Error(`unknown unit ${JSON.stringify(unit)} (want one of: ${UNITS.join(", ")})`);
  unit = canonicalUnit(unit);
  return withWriteTransaction((db) => recordEarnInDatabase(db, source, amount, note, unit, externalRef).state);
}

export interface SellerSettlementInput {
  network: "eip155:8453";
  txHash: string;
  token: string;
  amountAtomic: string;
  recipient: string;
  verificationStatus: "verified";
  note?: string;
  unit?: string;
}

const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** Record a previously verified public settlement exactly once. No RPC call occurs here. */
export function recordSellerSettlement(input: SellerSettlementInput): { state: LedgerState; inserted: boolean } {
  if (input.network !== "eip155:8453") throw new Error("only verified Base mainnet settlements are accepted");
  if (!/^0x[0-9a-fA-F]{64}$/.test(input.txHash)) throw new Error("settlement transaction hash is invalid");
  if (input.verificationStatus !== "verified") throw new Error("settlement must be verified before ledger entry");
  if (input.token.toLowerCase() !== BASE_USDC.toLowerCase()) throw new Error("settlement token is not Base USDC");
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.recipient)) throw new Error("settlement recipient is invalid");
  if (!PAY_TO || input.recipient.toLowerCase() !== PAY_TO.toLowerCase()) throw new Error("settlement recipient does not match configured seller");
  if (!/^\d+$/.test(input.amountAtomic)) throw new Error("settlement amount must be atomic integer text");
  const amount = BigInt(input.amountAtomic);
  if (amount <= 0n || amount > 100_000n) throw new Error("settlement amount exceeds the fixed $0.10 cap");
  const unit = input.unit ?? "payments";
  if (!isValidUnit(unit)) throw new Error(`unknown unit ${JSON.stringify(unit)}`);
  const externalRef = `base:${input.txHash.toLowerCase()}`;
  return withWriteTransaction((db) => recordEarnMicrosInDatabase(db, "seller", Number(amount), input.note ?? "verified Base x402 settlement", unit, externalRef));
}

export function recordTrade(symbol: string, side: string, sizeUsdc: number, pnl: number, note: string): LedgerState {
  assertMoney(sizeUsdc, "trade size");
  if (!Number.isFinite(pnl)) throw new Error("trade pnl must be finite");
  return withWriteTransaction((db) => {
    const current = loadLedgerFromDatabase(db);
    const policy = tradePolicy(current, sizeUsdc);
    if (!policy.ok) {
      if (policy.haltReason) return setHaltedInDatabase(db, true, policy.haltReason);
      throw new Error(policy.reason);
    }
    const state = recordTradeInDatabase(db, symbol, side, sizeUsdc, pnl, note);
    const dayLoss = state.trades.filter((t) => t.ts.startsWith(today())).reduce((a, b) => a + b.pnl, 0);
    if (-dayLoss >= (BUDGETS.tradingBankroll * BUDGETS.dailyStopPct) / 100) {
      return setHaltedInDatabase(db, true, `daily stop -${BUDGETS.dailyStopPct}% hit`);
    }
    if (-state.tradingPnl >= (BUDGETS.tradingBankroll * BUDGETS.weeklyStopPct) / 100) {
      return setHaltedInDatabase(db, true, `weekly stop -${BUDGETS.weeklyStopPct}% hit`);
    }
    return state;
  });
}

export function unhalt(): LedgerState {
  return withWriteTransaction((db) => setHaltedInDatabase(db, false));
}

export function databaseIntegrity(): { journalBalanced: boolean } {
  return { journalBalanced: journalIsBalanced(getDatabase()) };
}

// Kept exported for compatibility with callers that need the exact precision constant.
export { MICROS_PER_USDC, amountToMicros };
