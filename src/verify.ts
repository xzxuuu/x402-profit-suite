import { githubStats } from "./services/github-stats.js";
import { signalPack } from "./services/signal-pack.js";
import { summarizeUrl } from "./services/summarize.js";
import { loadLedger, summary, canSpend, canTrade, riskStatus } from "./ledger.js";
import { recordCall, meterSummary } from "./meter.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

// Offline-safe verification: ledger math always runs; network checks best-effort.
let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) {
    pass++;
    console.log(`PASS ${name} ${extra}`);
  } else {
    fail++;
    console.log(`FAIL ${name} ${extra}`);
  }
};

const s = loadLedger();
ok("ledger-equity-number", typeof summary(s).equity === "number", `equity=${summary(s).equity}`);
ok("spend-guard-blocks-huge-tx", canSpend(s, 9999).ok === false);
ok("trade-guard-blocks-huge-size", canTrade(s, 9999).ok === false);

try {
  const g = await githubStats("coinbase/x402");
  ok("github-stats-live", typeof g.stars === "number", `stars=${(g as any).stars}`);
} catch (e: any) {
  console.log(`SKIP github-stats-live (offline?): ${safeErrorMessage(e)}`);
}
try {
  const sp = await signalPack("bitcoin");
  ok("signal-pack-live", Array.isArray((sp as any).rows));
} catch (e: any) {
  console.log(`SKIP signal-pack-live (offline/rate-limit?): ${safeErrorMessage(e)}`);
}
// SSRF guard: must reject without touching private targets (incl. Codex #10 vectors)
for (const bad of ["http://169.254.169.254/", "http://10.0.0.1/", "http://localhost:8080/", "http://192.168.1.1/", "http://[::1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://[::ffff:127.0.0.1]/", "http://0177.0.0.1/", "http://2130706433/", "http://[ff02::1]/", "http://100.64.0.1/"]) {
  try {
    await summarizeUrl(bad);
    ok(`ssrf-blocks-${new URL(bad).hostname}`, false);
  } catch (e: any) {
    ok(`ssrf-blocks-${new URL(bad).hostname}`, /private|dns|invalid/.test(safeErrorMessage(e)), safeErrorMessage(e).slice(0, 40));
  }
}
// Meter roundtrip (writes one synthetic event to the local SQLite kernel)
recordCall("GET /api/verify-probe", "test", 0, true, 1, "verify");
ok("meter-roundtrip", meterSummary().calls >= 1);
// Risk governor shape (offline)
const risk = riskStatus();
ok("risk-shape", typeof risk.equity === "number" && typeof risk.halted === "boolean");
// Treasury quote: live Base RPC, best-effort
try {
  const { treasuryQuote } = await import("./treasury.js");
  const q: any = await treasuryQuote(100);
  ok("treasury-quote-live", q.apyPct > 0 && q.apyPct < 50, `apy=${q.apyPct}%`);
} catch (e: any) {
  console.log(`SKIP treasury-quote-live (offline?): ${safeErrorMessage(e)}`);
}
console.log(`\nverify: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
