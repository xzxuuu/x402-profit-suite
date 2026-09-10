// GET /api/signal-pack?assets=bitcoin,ethereum — free CoinGecko + heuristic signals. Price: $0.05
export async function signalPack(assetsCsv = "bitcoin,ethereum,solana") {
  const assets = assetsCsv.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 10);
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(assets.join(","))}&vs_currencies=usd&include_24hr_change=true&include_7d_change=true`;
  const r = await fetch(url, { headers: { "user-agent": "x402-profit-suite/0.1" } });
  if (!r.ok) throw new Error(`coingecko ${r.status} (rate-limited? retry)`);
  const prices = (await r.json()) as Record<string, { usd: number; usd_24h_change?: number }>;
  const rows = assets.map((a) => {
    const p = prices[a];
    if (!p) return { asset: a, error: "no data" };
    const chg = p.usd_24h_change ?? 0;
    const signal = chg > 5 ? "momentum-up" : chg < -5 ? "washout-watch" : "range";
    return { asset: a, usd: p.usd, change24h: Math.round(chg * 100) / 100, signal };
  });
  return {
    generatedAt: new Date().toISOString(),
    disclaimer: "Not financial advice. Paper signals only.",
    rows,
  };
}
