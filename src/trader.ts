import "dotenv/config";
import { BUDGETS, TRADER_MODE } from "./config.js";
import { canTrade, loadLedger, recordTrade, summary } from "./ledger.js";
import { memeCheck, spiralTicketSize, getExperiment } from "./markets.js";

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
  const spiral = spiralTicketSize(BUDGETS.tradingBankroll * (BUDGETS.maxTradeRiskPct / 100));
  console.log(`[trader] mode=${TRADER_MODE} bankroll=$${BUDGETS.tradingBankroll} equity=$${summary(s).equity} spiral-ticket=$${spiral.size} (W${spiral.wins}/L${spiral.losses})`);
  const chk = canTrade(s, size);
  if (!chk.ok) {
    console.log(`[trader] BLOCKED: ${chk.reason}`);
    return;
  }
  // Memecoin desk: enforced filters + open experiment required. No exp = no ticket.
  if (process.argv.includes("--desk")) {
    const desk = process.argv[process.argv.indexOf("--desk") + 1];
    if (desk === "meme") {
      const expId = process.argv[process.argv.indexOf("--exp") + 1];
      const exp = expId ? getExperiment(expId) : undefined;
      if (!exp || exp.status !== "open") {
        console.log("[trader] BLOCKED: meme desk needs an open experiment (npm run desk -- plan <thesis> <invalidation> <maxLoss>)");
        return;
      }
      const liq = Number(process.argv[process.argv.indexOf("--liq") + 1] ?? NaN);
      const vol = Number(process.argv[process.argv.indexOf("--vol") + 1] ?? NaN);
      const lev = Number(process.argv.includes("--lev") ? process.argv[process.argv.indexOf("--lev") + 1] : 1);
      if (!Number.isFinite(liq) || !Number.isFinite(vol)) {
        console.log("[trader] BLOCKED: pass --liq <usd> --vol <24h-usd> (from DEX Screener)");
        return;
      }
      const gate = memeCheck(symbol, size, liq, vol, lev);
      if (!gate.pass) {
        console.log(`[trader] BLOCKED meme filters: ${gate.reasons.join("; ")}`);
        return;
      }
      console.log(`[trader] meme gate PASS under ${exp.id} (maxLoss=$${exp.maxLossUsdc})`);
    }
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
