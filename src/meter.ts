import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./kernel/database.js";
import { amountToMicros, microsToAmount } from "./kernel/legacy.js";

// Per-paid-call metering. Runtime events live in the SQLite kernel; legacy
// JSONL history is imported once and retained as migration evidence.
export interface MeterEvent { ts: string; route: string; network: string; amountUsdc: number; ok: boolean; ms: number; ref: string }

export function routeAmount(route: string, prices: Readonly<Record<string, string>>): number {
  const amount = Number(String(prices[route] ?? "").replace(/^\$/, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : 0;
}

export function recordCall(route: string, network: string, amountUsdc: number, ok: boolean, ms: number, ref = "") {
  if (!Number.isFinite(amountUsdc) || amountUsdc < 0) throw new Error("meter amount must be finite and nonnegative");
  if (!Number.isSafeInteger(ms) || ms < 0) throw new Error("meter duration must be a nonnegative integer");
  const eventId = `meter-${crypto.randomUUID()}`;
  withWriteTransaction((db) => {
    db.prepare("INSERT INTO meter_events(id, ts, route, network, amount_micros, ok, ms, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      eventId,
      new Date().toISOString(),
      route.slice(0, 160),
      network.slice(0, 80),
      amountToMicros(amountUsdc, "meter amount"),
      ok ? 1 : 0,
      ms,
      ref.slice(0, 64),
    );
  });
}

export function meterSummary(prices: Readonly<Record<string, string>> = {}) {
  const rows = getDatabase().prepare("SELECT route, amount_micros, ok FROM meter_events ORDER BY ts, id").all() as { route: string; amount_micros: number; ok: number }[];
  const byRoute: Record<string, { calls: number; ok: number; revenueUsdc: number }> = {};
  let calls = 0;
  let revenueUsdc = 0;
  for (const event of rows) {
    calls++;
    const route = (byRoute[event.route] ??= { calls: 0, ok: 0, revenueUsdc: 0 });
    route.calls++;
    if (event.ok) {
      // Preserve the historical backfill behavior for successful events that
      // were written as zero by the pre-fix method-aware meter.
      const amountUsdc = event.amount_micros === 0 ? routeAmount(event.route, prices) : microsToAmount(event.amount_micros);
      route.ok++;
      route.revenueUsdc = Math.round((route.revenueUsdc + amountUsdc) * 100) / 100;
      revenueUsdc = Math.round((revenueUsdc + amountUsdc) * 100) / 100;
    }
  }
  return { calls, revenueUsdc, byRoute };
}

export function meterIntegrity(): { eventCount: number; nonnegative: boolean } {
  const rows = getDatabase().prepare("SELECT amount_micros, ms FROM meter_events").all() as { amount_micros: number; ms: number }[];
  return { eventCount: rows.length, nonnegative: rows.every((row) => row.amount_micros >= 0 && row.ms >= 0) };
}
