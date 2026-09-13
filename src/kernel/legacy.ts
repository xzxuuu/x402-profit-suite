import { createHash } from "node:crypto";
import type { SqlDatabase } from "./database.js";
import { UNIT_MANIFESTS } from "./units.js";

export const MICROS_PER_USDC = 1_000_000;

export interface LegacySpend {
  ts: string;
  bucket: "ops" | "x402";
  amount: number;
  note: string;
  unit?: string;
}

export interface LegacyEarn {
  ts: string;
  source: "seller" | "bounty" | "freelance";
  amount: number;
  note: string;
  unit?: string;
}

export interface LegacyTrade {
  ts: string;
  symbol: string;
  side: string;
  sizeUsdc: number;
  pnl: number;
  note: string;
}

export interface LegacyLedger {
  startedAt: string;
  startingCapital: number;
  opsSpent: number;
  x402Spent: number;
  tradingPnl: number;
  sellerEarned: number;
  bountyEarned: number;
  freelanceEarned: number;
  units?: Record<string, { spent: number; earned: number }>;
  trades?: LegacyTrade[];
  spends?: LegacySpend[];
  earns?: LegacyEarn[];
  halted?: boolean;
  haltReason?: string;
}

export function amountToMicros(amount: number, label = "amount"): number {
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`${label} must be a finite nonnegative number`);
  const micros = Math.round(amount * MICROS_PER_USDC);
  if (!Number.isSafeInteger(micros) || Math.abs(amount * MICROS_PER_USDC - micros) > 1e-6) {
    throw new Error(`${label} must be representable in six-decimal USDC units`);
  }
  return micros;
}

export function signedAmountToMicros(amount: number, label = "amount"): number {
  if (!Number.isFinite(amount)) throw new Error(`${label} must be finite`);
  const micros = Math.round(amount * MICROS_PER_USDC);
  if (!Number.isSafeInteger(micros) || Math.abs(amount * MICROS_PER_USDC - micros) > 1e-6) {
    throw new Error(`${label} must be representable in six-decimal currency units`);
  }
  return micros;
}

export function microsToAmount(micros: number): number {
  return Math.round((micros / MICROS_PER_USDC) * 1_000_000) / 1_000_000;
}

function assertLegacy(s: LegacyLedger): void {
  if (!s || typeof s !== "object") throw new Error("ledger seed must be an object");
  if (typeof s.startedAt !== "string" || !Number.isFinite(Date.parse(s.startedAt))) throw new Error("ledger seed startedAt is invalid");
  for (const [key, value] of Object.entries({
    startingCapital: s.startingCapital,
    opsSpent: s.opsSpent,
    x402Spent: s.x402Spent,
    tradingPnl: s.tradingPnl,
    sellerEarned: s.sellerEarned,
    bountyEarned: s.bountyEarned,
    freelanceEarned: s.freelanceEarned,
  })) {
    if (!Number.isFinite(value)) throw new Error(`ledger seed ${key} is invalid`);
  }
  if (s.startingCapital < 0 || s.opsSpent < 0 || s.x402Spent < 0 || s.sellerEarned < 0 || s.bountyEarned < 0 || s.freelanceEarned < 0) throw new Error("ledger seed totals cannot be negative");
  if (s.halted !== undefined && typeof s.halted !== "boolean") throw new Error("ledger seed halted flag is invalid");
  if (s.haltReason !== undefined && (typeof s.haltReason !== "string" || s.haltReason.length > 1_000)) throw new Error("ledger seed halt reason is invalid");
  for (const [name, collection] of [["spends", s.spends], ["earns", s.earns], ["trades", s.trades]] as const) {
    if (collection !== undefined && !Array.isArray(collection)) throw new Error(`ledger seed ${name} must be an array`);
  }
  for (const [index, entry] of (s.spends ?? []).entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !["ops", "x402"].includes(entry.bucket) || typeof entry.ts !== "string" || !Number.isFinite(Date.parse(entry.ts)) || typeof entry.amount !== "number" || !Number.isFinite(entry.amount) || entry.amount < 0 || typeof entry.note !== "string" || entry.note.length > 2_000 || (entry.unit !== undefined && typeof entry.unit !== "string")) throw new Error(`ledger seed spend ${index} is invalid`);
  }
  for (const [index, entry] of (s.earns ?? []).entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !["seller", "bounty", "freelance"].includes(entry.source) || typeof entry.ts !== "string" || !Number.isFinite(Date.parse(entry.ts)) || typeof entry.amount !== "number" || !Number.isFinite(entry.amount) || entry.amount < 0 || typeof entry.note !== "string" || entry.note.length > 2_000 || (entry.unit !== undefined && typeof entry.unit !== "string")) throw new Error(`ledger seed earn ${index} is invalid`);
  }
  for (const [index, entry] of (s.trades ?? []).entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.ts !== "string" || !Number.isFinite(Date.parse(entry.ts)) || typeof entry.symbol !== "string" || !entry.symbol || entry.symbol.length > 120 || typeof entry.side !== "string" || !entry.side || entry.side.length > 40 || typeof entry.sizeUsdc !== "number" || !Number.isFinite(entry.sizeUsdc) || entry.sizeUsdc < 0 || typeof entry.pnl !== "number" || !Number.isFinite(entry.pnl) || typeof entry.note !== "string" || entry.note.length > 2_000) throw new Error(`ledger seed trade ${index} is invalid`);
  }
}

function safeUnit(value: string | undefined): string {
  if (value === "bounties") return "security";
  return value && value in UNIT_MANIFESTS ? value : "holdco";
}

function insertJournal(db: SqlDatabase, id: string, unit: string, source: string, note: string, amountMicros: number, debit: string, credit: string, externalRef: string): void {
  db.prepare("INSERT OR IGNORE INTO journal_transactions(id, unit, source, external_ref, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, unit, source, externalRef, note, new Date().toISOString());
  const exists = db.prepare("SELECT id FROM journal_lines WHERE transaction_id=?").get(id) as { id?: number } | undefined;
  if (exists) return;
  db.prepare("INSERT INTO journal_lines(transaction_id, account, unit, currency, amount_micros, direction) VALUES (?, ?, ?, 'USDC', ?, 'debit')").run(id, debit, unit, amountMicros);
  db.prepare("INSERT INTO journal_lines(transaction_id, account, unit, currency, amount_micros, direction) VALUES (?, ?, ?, 'USDC', ?, 'credit')").run(id, credit, unit, amountMicros);
}

export function importLegacyLedger(db: SqlDatabase, raw: LegacyLedger, source = "legacy"): { spends: number; earns: number; trades: number } {
  assertLegacy(raw);
  if (db.prepare("SELECT id FROM ledger_meta WHERE id=1").get()) throw new Error("ledger already initialized");
  const spends = raw.spends ?? [];
  const earns = raw.earns ?? [];
  const trades = raw.trades ?? [];
  const startingCapitalMicros = amountToMicros(raw.startingCapital, "startingCapital");
  const tradingPnlMicros = signedAmountToMicros(raw.tradingPnl, "tradingPnl");

  db.prepare("INSERT INTO ledger_meta(id, started_at, starting_capital_micros, trading_pnl_micros, halted, halt_reason) VALUES (1, ?, ?, ?, ?, ?)").run(
    String(raw.startedAt || new Date().toISOString()),
    startingCapitalMicros,
    tradingPnlMicros,
    raw.halted ? 1 : 0,
    raw.haltReason ?? null,
  );
  insertJournal(db, "opening-capital", "holdco", "bootstrap", "opening capital", startingCapitalMicros, "cash", "opening_equity", `${source}:opening`);

  const insertSpend = db.prepare("INSERT INTO spends(id, ts, bucket, amount_micros, note, unit, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const [index, entry] of spends.entries()) {
    const id = `legacy-spend-${index}`;
    const amountMicros = amountToMicros(entry.amount, `spend ${index}`);
    const unit = safeUnit(entry.unit);
    insertSpend.run(id, String(entry.ts), entry.bucket, amountMicros, String(entry.note ?? ""), unit, `${source}:spend:${index}`);
    insertJournal(db, `journal-${id}`, unit, "legacy-spend", String(entry.note ?? ""), amountMicros, `expense:${entry.bucket}`, "cash", `${source}:journal:spend:${index}`);
  }

  const insertEarn = db.prepare("INSERT INTO earns(id, ts, source, amount_micros, note, unit, external_ref) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const [index, entry] of earns.entries()) {
    const id = `legacy-earn-${index}`;
    const amountMicros = amountToMicros(entry.amount, `earn ${index}`);
    const unit = safeUnit(entry.unit);
    insertEarn.run(id, String(entry.ts), entry.source, amountMicros, String(entry.note ?? ""), unit, `${source}:earn:${index}`);
    insertJournal(db, `journal-${id}`, unit, "legacy-earn", String(entry.note ?? ""), amountMicros, "cash", `revenue:${entry.source}`, `${source}:journal:earn:${index}`);
  }

  const insertTrade = db.prepare("INSERT INTO trades(id, ts, symbol, side, size_micros, pnl_micros, note) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const [index, entry] of trades.entries()) {
    const id = `legacy-trade-${index}`;
    const pnlMicros = signedAmountToMicros(entry.pnl, `trade ${index} pnl`);
    insertTrade.run(id, String(entry.ts), String(entry.symbol), String(entry.side), amountToMicros(entry.sizeUsdc, `trade ${index}`), pnlMicros, String(entry.note ?? ""));
    if (pnlMicros !== 0) {
      const positive = pnlMicros > 0;
      insertJournal(db, `journal-${id}`, "markets", "legacy-trade", String(entry.note ?? ""), Math.abs(pnlMicros), positive ? "paper_asset" : "paper_pnl", positive ? "paper_pnl" : "paper_asset", `${source}:journal:trade:${index}`);
    }
  }

  const expected = {
    spends: spends.reduce((sum, e) => sum + amountToMicros(e.amount), 0),
    earns: earns.reduce((sum, e) => sum + amountToMicros(e.amount), 0),
    trades: trades.reduce((sum, e) => sum + signedAmountToMicros(e.pnl, "trade pnl"), 0),
  };
  const declaredSpends = Math.round((raw.opsSpent + raw.x402Spent) * MICROS_PER_USDC);
  const declaredEarns = Math.round((raw.sellerEarned + raw.bountyEarned + raw.freelanceEarned) * MICROS_PER_USDC);
  if (expected.spends !== declaredSpends) throw new Error(`legacy spend totals do not reconcile (${expected.spends} != ${declaredSpends})`);
  if (expected.earns !== declaredEarns) throw new Error(`legacy earn totals do not reconcile (${expected.earns} != ${declaredEarns})`);
  if (expected.trades !== tradingPnlMicros) throw new Error(`legacy trading P&L does not reconcile (${expected.trades} != ${tradingPnlMicros})`);

  return { spends: spends.length, earns: earns.length, trades: trades.length };
}

export function sourceHash(contents: string): string {
  return createHash("sha256").update(contents).digest("hex");
}
