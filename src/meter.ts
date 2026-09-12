import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";

// Per-paid-call metering. Append-only JSONL, totals only — no IPs, no payloads.
// NOTE: handlers run pre-settlement (settle-after-handler), so a metered call
// means "served"; settlement failures are facilitator-side and rare.
export interface MeterEvent { ts: string; route: string; network: string; amountUsdc: number; ok: boolean; ms: number; ref: string }

const METER_PATH = new URL("../data/meter.jsonl", import.meta.url);

function ensure() {
  try {
    mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  } catch {}
  if (!existsSync(METER_PATH)) writeFileSync(METER_PATH, "");
}

export function recordCall(route: string, network: string, amountUsdc: number, ok: boolean, ms: number, ref = "") {
  ensure();
  const ev: MeterEvent = { ts: new Date().toISOString(), route, network, amountUsdc, ok, ms, ref: ref.slice(0, 64) };
  appendFileSync(METER_PATH, JSON.stringify(ev) + "\n");
}

export function meterSummary() {
  ensure();
  const lines = readFileSync(METER_PATH, "utf-8").split("\n").filter(Boolean);
  const byRoute: Record<string, { calls: number; ok: number; revenueUsdc: number }> = {};
  let calls = 0;
  let revenueUsdc = 0;
  for (const l of lines) {
    try {
      const e = JSON.parse(l) as MeterEvent;
      calls++;
      const r = (byRoute[e.route] ??= { calls: 0, ok: 0, revenueUsdc: 0 });
      r.calls++;
      if (e.ok) {
        r.ok++;
        r.revenueUsdc = Math.round((r.revenueUsdc + e.amountUsdc) * 100) / 100;
        revenueUsdc = Math.round((revenueUsdc + e.amountUsdc) * 100) / 100;
      }
    } catch {}
  }
  return { calls, revenueUsdc, byRoute };
}
