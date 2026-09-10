import "dotenv/config";
import { BUDGETS, TRADER_MODE } from "./config.js";
import { canTrade, loadLedger, recordTrade, summary } from "./ledger.js";

// Rule-bound trader. PAPER by default (no keys, no orders).
// Live mode is intentionally NOT implemented to send orders — it prints the
// order ticket and requires manual execution until you approve a broker.
// Aggressive profile from user: max 10% bankroll/position, max 3 open,
// daily stop -15%, weekly stop -30% (enforced in ledger.ts).
async function priceUsd(id: string): Promise<number> {
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`);
  if (!r.ok) throw new Error(`coingecko ${r.status}`);
  const j = (await r.json()) as any;
  return j[id]?.usd ?? NaN;
}

async function main() {
  const [symbol = "bitcoin", side = "long", sizeStr = "5"] = process.argv.slice(2);
  const size = Number(sizeStr);
  const s = loadLedger();
  console.log(`[trader] mode=${TRADER_MODE} bankroll=$${BUDGETS.tradingBankroll} equity=$${summary(s).equity}`);
  const chk = canTrade(s, size);
  if (!chk.ok) {
    console.log(`[trader] BLOCKED: ${chk.reason}`);
    return;
  }
  if (TRADER_MODE !== "live") {
    // Paper: mark-to-market instantly with 0 pnl (entry ticket), exit via --close
    console.log(`[trader] PAPER ticket: ${side} $${size} ${symbol} @ $${await priceUsd(symbol).catch(() => NaN)}`);
    console.log("[trader] To close with pnl: npm run trader -- bitcoin long 5 --close <pnl>");
    if (process.argv.includes("--close")) {
      const pnl = Number(process.argv[process.argv.indexOf("--close") + 1] ?? 0);
      recordTrade(symbol, side, size, pnl, "paper close");
      console.log(`[trader] closed pnl=$${pnl} total=${summary(loadLedger()).tradingPnl}`);
    } else {
      console.log("[trader] (no pnl recorded — entry only)");
    }
    return;
  }
  console.log("[trader] LIVE mode: manual-execution gate. Ticket above — execute on exchange, then record with --close <pnl>.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
