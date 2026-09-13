import crypto from "node:crypto";
import type { SqlDatabase } from "./database.js";
import { MICROS_PER_USDC, amountToMicros, microsToAmount } from "./legacy.js";
import type { JournalLine, JournalTransaction, UnitId } from "./types.js";
import type { LedgerState } from "../ledger.js";

const DEFAULT_STARTING_CAPITAL = 100_000_000;

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function now(): string {
  return new Date().toISOString();
}

function id(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function unitName(value: string | null | undefined): string {
  return value || "holdco";
}

function ensureLedgerMeta(db: SqlDatabase): void {
  if (db.prepare("SELECT id FROM ledger_meta WHERE id=1").get()) return;
  const createdAt = now();
  db.prepare("INSERT INTO ledger_meta(id, started_at, starting_capital_micros, trading_pnl_micros, halted) VALUES (1, ?, ?, 0, 0)").run(createdAt, DEFAULT_STARTING_CAPITAL);
  createJournal(db, {
    id: "opening-capital",
    unitId: "holdco" as UnitId,
    source: "bootstrap",
    externalRef: "bootstrap:opening",
    note: "opening capital",
    createdAt,
    lines: [
      { account: "cash", unitId: "holdco" as UnitId, currency: "USDC", amountMicros: DEFAULT_STARTING_CAPITAL, direction: "debit" },
      { account: "opening_equity", unitId: "holdco" as UnitId, currency: "USDC", amountMicros: DEFAULT_STARTING_CAPITAL, direction: "credit" },
    ],
  });
}

export function createJournal(db: SqlDatabase, transaction: JournalTransaction): void {
  if (!transaction.id || !transaction.unitId || !transaction.source || !transaction.note || !transaction.createdAt) {
    throw new Error("journal transaction metadata is invalid");
  }
  for (const line of transaction.lines) {
    if (!line.account || !line.unitId || !["USD", "USDC"].includes(line.currency) || !["debit", "credit"].includes(line.direction)) {
      throw new Error("journal line metadata is invalid");
    }
    if (!Number.isSafeInteger(line.amountMicros) || line.amountMicros < 0) throw new Error("journal amount must be a nonnegative safe integer");
  }
  const byCurrency = new Map<JournalLine["currency"], { debit: number; credit: number; lines: number }>();
  for (const line of transaction.lines) {
    const totals = byCurrency.get(line.currency) ?? { debit: 0, credit: 0, lines: 0 };
    totals.lines++;
    if (line.direction === "debit") totals.debit += line.amountMicros;
    else totals.credit += line.amountMicros;
    byCurrency.set(line.currency, totals);
  }
  const balanced = transaction.lines.length >= 2 && [...byCurrency.values()].every((totals) =>
    totals.lines >= 2 && totals.debit === totals.credit && Number.isSafeInteger(totals.debit) && Number.isSafeInteger(totals.credit) && totals.debit >= 0 && totals.credit >= 0
  );
  if (!balanced) {
    throw new Error("journal transaction is not balanced");
  }
  const existing = transaction.externalRef
    ? db.prepare("SELECT id FROM journal_transactions WHERE external_ref=?").get(transaction.externalRef) as { id?: string } | undefined
    : undefined;
  if (existing?.id) {
    if (existing.id !== transaction.id) throw new Error(`journal external reference already exists: ${transaction.externalRef}`);
    return;
  }
  db.prepare("INSERT INTO journal_transactions(id, unit, source, external_ref, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    transaction.id,
    transaction.unitId,
    transaction.source,
    transaction.externalRef ?? null,
    transaction.note,
    transaction.createdAt,
  );
  const insert = db.prepare("INSERT INTO journal_lines(transaction_id, account, unit, currency, amount_micros, direction) VALUES (?, ?, ?, ?, ?, ?)");
  for (const line of transaction.lines) {
    insert.run(transaction.id, line.account, line.unitId, line.currency, line.amountMicros, line.direction);
  }
}

function rowsToLedger(db: SqlDatabase): LedgerState {
  ensureLedgerMeta(db);
  const meta = db.prepare("SELECT started_at, starting_capital_micros, trading_pnl_micros, halted, halt_reason FROM ledger_meta WHERE id=1").get() as {
    started_at: string; starting_capital_micros: number; trading_pnl_micros: number; halted: number; halt_reason?: string | null;
  };
  const spendsRows = db.prepare("SELECT ts, bucket, amount_micros, note, unit FROM spends ORDER BY ts, id").all() as { ts: string; bucket: "ops" | "x402"; amount_micros: number; note: string; unit: string }[];
  const earnsRows = db.prepare("SELECT ts, source, amount_micros, note, unit FROM earns ORDER BY ts, id").all() as { ts: string; source: "seller" | "bounty" | "freelance"; amount_micros: number; note: string; unit: string }[];
  const tradesRows = db.prepare("SELECT ts, symbol, side, size_micros, pnl_micros, note FROM trades ORDER BY ts, id").all() as { ts: string; symbol: string; side: string; size_micros: number; pnl_micros: number; note: string }[];
  const units: Record<string, { spent: number; earned: number }> = {};
  const addUnit = (unit: string, spent: number, earned: number) => {
    const book = units[unit] ??= { spent: 0, earned: 0 };
    book.spent = roundMoney(book.spent + spent);
    book.earned = roundMoney(book.earned + earned);
  };
  const spends = spendsRows.map((row) => {
    const amount = microsToAmount(row.amount_micros);
    addUnit(unitName(row.unit), amount, 0);
    return { ts: row.ts, bucket: row.bucket, amount, note: row.note, unit: unitName(row.unit) };
  });
  const earns = earnsRows.map((row) => {
    const amount = microsToAmount(row.amount_micros);
    addUnit(unitName(row.unit), 0, amount);
    return { ts: row.ts, source: row.source, amount, note: row.note, unit: unitName(row.unit) };
  });
  const trades = tradesRows.map((row) => ({
    ts: row.ts,
    symbol: row.symbol,
    side: row.side,
    sizeUsdc: microsToAmount(row.size_micros),
    pnl: microsToAmount(row.pnl_micros),
    note: row.note,
  }));
  const opsSpent = spends.filter((row) => row.bucket === "ops").reduce((sum, row) => sum + row.amount, 0);
  const x402Spent = spends.filter((row) => row.bucket === "x402").reduce((sum, row) => sum + row.amount, 0);
  const sellerEarned = earns.filter((row) => row.source === "seller").reduce((sum, row) => sum + row.amount, 0);
  const bountyEarned = earns.filter((row) => row.source === "bounty").reduce((sum, row) => sum + row.amount, 0);
  const freelanceEarned = earns.filter((row) => row.source === "freelance").reduce((sum, row) => sum + row.amount, 0);
  return {
    startedAt: meta.started_at,
    startingCapital: microsToAmount(meta.starting_capital_micros),
    opsSpent: roundMoney(opsSpent),
    x402Spent: roundMoney(x402Spent),
    tradingPnl: microsToAmount(meta.trading_pnl_micros),
    sellerEarned: roundMoney(sellerEarned),
    bountyEarned: roundMoney(bountyEarned),
    freelanceEarned: roundMoney(freelanceEarned),
    units,
    trades,
    spends,
    earns,
    halted: Boolean(meta.halted),
    ...(meta.halt_reason ? { haltReason: meta.halt_reason } : {}),
  };
}

export function loadLedgerFromDatabase(db: SqlDatabase): LedgerState {
  return rowsToLedger(db);
}

function insertSpend(db: SqlDatabase, bucket: "ops" | "x402", amountMicros: number, note: string, unit: string): void {
  const entryId = id("spend");
  db.prepare("INSERT INTO spends(id, ts, bucket, amount_micros, note, unit, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)").run(entryId, now(), bucket, amountMicros, note, unit, entryId);
  createJournal(db, {
    id: `journal-${entryId}`,
    unitId: unit as UnitId,
    source: "spend",
    externalRef: `spend:${entryId}`,
    note,
    createdAt: now(),
    lines: [
      { account: `expense:${bucket}`, unitId: unit as UnitId, currency: "USDC", amountMicros, direction: "debit" },
      { account: "cash", unitId: unit as UnitId, currency: "USDC", amountMicros, direction: "credit" },
    ],
  });
}

export interface EarnResult {
  state: LedgerState;
  inserted: boolean;
}

export function insertEarn(db: SqlDatabase, source: "seller" | "bounty" | "freelance", amountMicros: number, note: string, unit: string, externalRef?: string, currency: "USD" | "USDC" = "USDC"): EarnResult {
  if (externalRef) {
    const existing = db.prepare("SELECT id, amount_micros, source, note, unit, currency FROM earns WHERE external_ref=?").get(externalRef) as { id: string; amount_micros: number; source: string; note: string; unit: string; currency: string } | undefined;
    if (existing) {
      if (existing.amount_micros !== amountMicros || existing.source !== source || existing.unit !== unit || existing.currency !== currency) throw new Error("external earn reference conflicts with existing ledger entry");
      return { state: rowsToLedger(db), inserted: false };
    }
  }
  const entryId = id("earn");
  db.prepare("INSERT INTO earns(id, ts, source, amount_micros, note, unit, external_ref, currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(entryId, now(), source, amountMicros, note, unit, externalRef ?? null, currency);
  createJournal(db, {
    id: `journal-${entryId}`,
    unitId: unit as UnitId,
    source: "earn",
    externalRef: `earn:${externalRef ?? entryId}`,
    note,
    createdAt: now(),
    lines: [
      { account: "cash", unitId: unit as UnitId, currency, amountMicros, direction: "debit" },
      { account: `revenue:${source}`, unitId: unit as UnitId, currency, amountMicros, direction: "credit" },
    ],
  });
  return { state: rowsToLedger(db), inserted: true };
}

export function recordSpendInDatabase(db: SqlDatabase, bucket: "ops" | "x402", amount: number, note: string, unit: string): LedgerState {
  ensureLedgerMeta(db);
  insertSpend(db, bucket, amountToMicros(amount, "spend amount"), note, unit);
  return rowsToLedger(db);
}

export function recordEarnInDatabase(db: SqlDatabase, source: "seller" | "bounty" | "freelance", amount: number, note: string, unit: string, externalRef?: string): EarnResult {
  ensureLedgerMeta(db);
  return insertEarn(db, source, amountToMicros(amount, "earn amount"), note, unit, externalRef);
}

export function recordEarnMicrosInDatabase(db: SqlDatabase, source: "seller" | "bounty" | "freelance", amountMicros: number, note: string, unit: string, externalRef: string): EarnResult {
  ensureLedgerMeta(db);
  if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0) throw new Error("earn amount must be a positive safe integer in atomic units");
  return insertEarn(db, source, amountMicros, note, unit, externalRef);
}

export function recordTradeInDatabase(db: SqlDatabase, symbol: string, side: string, sizeUsdc: number, pnl: number, note: string): LedgerState {
  ensureLedgerMeta(db);
  const tradeId = id("trade");
  if (!Number.isFinite(pnl)) throw new Error("trade pnl must be finite");
  const pnlMicros = Math.round(pnl * MICROS_PER_USDC);
  if (!Number.isSafeInteger(pnlMicros) || Math.abs(pnl * MICROS_PER_USDC - pnlMicros) > 1e-6) throw new Error("trade pnl must be representable in six-decimal currency units");
  db.prepare("INSERT INTO trades(id, ts, symbol, side, size_micros, pnl_micros, note) VALUES (?, ?, ?, ?, ?, ?, ?)").run(tradeId, now(), symbol, side, amountToMicros(sizeUsdc, "trade size"), pnlMicros, note);
  if (pnlMicros !== 0) {
    const positive = pnlMicros > 0;
    createJournal(db, {
      id: `journal-${tradeId}`,
      unitId: "markets",
      source: "paper-trade",
      externalRef: `paper-trade:${tradeId}`,
      note,
      createdAt: now(),
      lines: [
        { account: positive ? "paper_asset" : "paper_pnl", unitId: "markets", currency: "USD", amountMicros: Math.abs(pnlMicros), direction: "debit" },
        { account: positive ? "paper_pnl" : "paper_asset", unitId: "markets", currency: "USD", amountMicros: Math.abs(pnlMicros), direction: "credit" },
      ],
    });
  }
  const totals = db.prepare("SELECT COALESCE(SUM(pnl_micros), 0) AS total FROM trades").get() as { total: number };
  db.prepare("UPDATE ledger_meta SET trading_pnl_micros=? WHERE id=1").run(totals.total);
  return rowsToLedger(db);
}

export function setHaltedInDatabase(db: SqlDatabase, halted: boolean, reason?: string): LedgerState {
  ensureLedgerMeta(db);
  db.prepare("UPDATE ledger_meta SET halted=?, halt_reason=? WHERE id=1").run(halted ? 1 : 0, halted ? reason ?? "stop hit" : null);
  return rowsToLedger(db);
}

export function journalIsBalanced(db: SqlDatabase): boolean {
  const transactions = db.prepare("SELECT id FROM journal_transactions").all() as { id: string }[];
  const lineCounts = db.prepare("SELECT transaction_id, COUNT(*) AS count FROM journal_lines GROUP BY transaction_id").all() as { transaction_id: string; count: number }[];
  const countByTransaction = new Map(lineCounts.map((row) => [row.transaction_id, row.count]));
  if (transactions.some((transaction) => (countByTransaction.get(transaction.id) ?? 0) < 2)) return false;
  const rows = db.prepare(`
    SELECT transaction_id,
      currency,
      COUNT(*) AS line_count,
      COALESCE(SUM(CASE WHEN direction='debit' THEN amount_micros ELSE 0 END), 0) AS debits,
      COALESCE(SUM(CASE WHEN direction='credit' THEN amount_micros ELSE 0 END), 0) AS credits
    FROM journal_lines
    GROUP BY transaction_id, currency
  `).all() as { transaction_id: string; line_count: number; debits: number; credits: number }[];
  return rows.length > 0 && rows.every((row) => row.line_count >= 2 && row.debits === row.credits && row.debits >= 0 && row.credits >= 0);
}

export function ledgerTotalsMicros(db: SqlDatabase): { spent: number; earned: number; tradingPnl: number } {
  const spent = db.prepare("SELECT COALESCE(SUM(amount_micros),0) AS n FROM spends").get() as { n: number };
  const earned = db.prepare("SELECT COALESCE(SUM(amount_micros),0) AS n FROM earns").get() as { n: number };
  const meta = db.prepare("SELECT trading_pnl_micros FROM ledger_meta WHERE id=1").get() as { trading_pnl_micros: number };
  return { spent: spent.n, earned: earned.n, tradingPnl: meta.trading_pnl_micros };
}
