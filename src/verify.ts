import { githubStats } from "./services/github-stats.js";
import { signalPack } from "./services/signal-pack.js";
import { loadLedger, summary, canSpend, canTrade } from "./ledger.js";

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
  console.log(`SKIP github-stats-live (offline?): ${e.message}`);
}
try {
  const sp = await signalPack("bitcoin");
  ok("signal-pack-live", Array.isArray((sp as any).rows));
} catch (e: any) {
  console.log(`SKIP signal-pack-live (offline/rate-limit?): ${e.message}`);
}
console.log(`\nverify: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
