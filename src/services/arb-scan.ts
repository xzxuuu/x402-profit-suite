// GET /api/arb-scan?tokens=bitcoin,ethereum — PAPER cross-venue spread scanner.
// Compares CoinGecko reference vs DEX Screener best pair on Base.
// PAPER ONLY: flags dislocations worth watching. Does NOT execute.
// Math: spread_bps - gas_bps - slip_bps = net_bps. Gas ~$0.01 round-trip Base.
const GAS_RT_USD = 0.01;

interface VenueQuote { venue: string; usd: number; liquidityUsd: number; volume24h: number }

async function gecko(assets: string[]): Promise<Record<string, number>> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(assets.join(","))}&vs_currencies=usd`;
  const r = await fetch(url, { headers: { "user-agent": "being-human/0.1" } });
  if (!r.ok) throw new Error(`coingecko ${r.status}`);
  const j = (await r.json()) as any;
  const out: Record<string, number> = {};
  for (const a of assets) if (j[a]?.usd) out[a] = j[a].usd;
  return out;
}

// Map CoinGecko ids to DEX Screener search terms (majors only — memecoins excluded by doctrine)
const SEARCH: Record<string, string> = {
  bitcoin: "WBTC", ethereum: "WETH", solana: "SOL", usd: "USDC",
  "usd-coin": "USDC", tether: "USDT", dai: "DAI",
};

async function dexBest(term: string): Promise<VenueQuote | null> {
  const r = await fetch(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(term)}`, {
    headers: { "user-agent": "being-human/0.1" },
  });
  if (!r.ok) return null;
  const j = (await r.json()) as any;
  const pairs: any[] = (j.pairs ?? []).filter((p: any) => p.chainId === "base" && Number(p.priceUsd) > 0);
  if (!pairs.length) return null;
  pairs.sort((a, b) => (Number(b.liquidity?.usd) || 0) - (Number(a.liquidity?.usd) || 0));
  const p = pairs[0];
  return {
    venue: `${p.dexId}`,
    usd: Number(p.priceUsd),
    liquidityUsd: Number(p.liquidity?.usd) || 0,
    volume24h: Number(p.volume?.h24) || 0,
  };
}

export async function arbScan(assetsCsv: string, sizeUsdc = 5) {
  const assets = assetsCsv.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 8);
  const ref = await gecko(assets);
  const rows = [];
  for (const a of assets) {
    // rate-limit safe: 1.2s between DEX batches (60 req/min)
    await new Promise((r) => setTimeout(r, 1200));
    const q = await dexBest(SEARCH[a] ?? a.toUpperCase());
    const px = ref[a];
    if (!px || !q) {
      rows.push({ asset: a, status: "no-data" });
      continue;
    }
    const spreadBps = ((q.usd - px) / px) * 10_000;
    const gasBps = (GAS_RT_USD / sizeUsdc) * 10_000;
    // slippage estimate: constant-product, size vs liquidity
    const slipBps = q.liquidityUsd > 0 ? (sizeUsdc / (2 * q.liquidityUsd)) * 10_000 : 999_999;
    const netBps = Math.abs(spreadBps) - gasBps - slipBps;
    const liquid = q.liquidityUsd >= 35_000;
    const volOk = q.volume24h >= 10 * sizeUsdc;
    rows.push({
      asset: a, refUsd: px, dexUsd: q.usd, venue: q.venue,
      liquidityUsd: Math.round(q.liquidityUsd), volume24h: Math.round(q.volume24h),
      spreadBps: Math.round(spreadBps * 10) / 10,
      netBps: Math.round(netBps * 10) / 10,
      verdict: !liquid ? "SKIP-thin-liquidity" : !volOk ? "SKIP-thin-volume" : netBps > 0 ? "WATCH-paper-only" : "no-edge",
    });
  }
  return {
    generatedAt: new Date().toISOString(),
    sizeUsdc,
    doctrine: "PAPER ONLY. Execution is bot-dominated (avg $0.69/trade industry-wide). This sells/scores data, never auto-trades.",
    rows,
  };
}
