import "dotenv/config";
import { BAZAAR_URLS, ENV, HAS_BUYER_KEYS } from "./config.js";
import { canSpend, loadLedger, recordSpend } from "./ledger.js";

// Buyer agent: pays for upstream x402 data ONLY when it feeds sellable output.
// Budget-guarded by ledger. Dry-run by default; --spend to actually pay.
const SPEND = process.argv.includes("--spend");

async function paidFetch(url: string): Promise<{ status: number; body: string }> {
  if (!HAS_BUYER_KEYS) {
    const r = await fetch(url);
    return { status: r.status, body: (await r.text()).slice(0, 2000) };
  }
  const { CdpX402Client } = await import("@coinbase/cdp-sdk/x402");
  const { wrapFetchWithPayment } = await import("@x402/fetch");
  const client = new CdpX402Client({ environment: ENV as "development" | "production" });
  const { evmAddress } = await client.getAddresses();
  console.log(`paying from ${evmAddress}`);
  const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, client as any);
  const r = await (fetchWithPayment as any)(url);
  return { status: r.status, body: (await r.text()).slice(0, 2000) };
}

async function main() {
  const s = loadLedger();
  console.log(`[buyer] env=${ENV} urls=${BAZAAR_URLS.length} spend-mode=${SPEND}`);
  if (BAZAAR_URLS.length === 0) {
    console.log("[buyer] set BAZAAR_URLS in .env to enable. Exiting (nothing to buy).");
    return;
  }
  for (const url of BAZAAR_URLS) {
    // Log/store host+path only: configured URLs could carry userinfo/query (Codex #9)
    const safe = (() => {
      try {
        const u = new URL(url);
        return `${u.host}${u.pathname}`;
      } catch {
        return "(unparseable-url)";
      }
    })();
    // Assume $0.05 worst-case upstream cost unless known cheaper
    const est = 0.05;
    const chk = canSpend(s, est);
    if (!chk.ok) {
      console.log(`[buyer] SKIP ${safe}: ${chk.reason}`);
      continue;
    }
    if (!SPEND) {
      console.log(`[buyer] DRY-RUN would pay ~$${est} for ${safe} (re-run with --spend)`);
      continue;
    }
    try {
      const r = await paidFetch(url);
      console.log(`[buyer] ${safe} -> HTTP ${r.status} :: ${r.body.slice(0, 200)}`);
      if (r.status === 200) recordSpend("x402", est, `buyer-agent ${safe}`);
    } catch (e: any) {
      console.log(`[buyer] FAIL ${safe}: ${e.message}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
