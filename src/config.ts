import "dotenv/config";

export const PORT = Number(process.env.PORT ?? 8402);
export const PAY_TO = (process.env.X402_PAY_TO ?? "") as `0x${string}`;
export const SOL_PAY_TO = (process.env.SOL_PAY_TO ?? "") as string;
export const HAS_SOL_PAY_TO = SOL_PAY_TO.length >= 32;

export const ENV = process.env.X402_ENV === "production" ? "production" : "development";
// Base + Solana (mainnets in prod, testnets in dev)
export const SOL_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const SOL_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const NETWORKS = (
  ENV === "production" ? ["eip155:8453", SOL_MAINNET] : ["eip155:84532", SOL_DEVNET]
).filter((n) => (n.startsWith("solana:") ? HAS_SOL_PAY_TO : true));
export const HAS_SELLER_KEYS =
  Boolean(process.env.CDP_API_KEY_ID) &&
  Boolean(process.env.CDP_API_KEY_SECRET) &&
  PAY_TO.startsWith("0x") &&
  PAY_TO.length > 10;

export const HAS_BUYER_KEYS =
  Boolean(process.env.CDP_API_KEY_ID) &&
  Boolean(process.env.CDP_API_KEY_SECRET) &&
  Boolean(process.env.CDP_WALLET_SECRET);

export const BUDGETS = {
  ops: Number(process.env.OPS_BUDGET ?? 15),
  x402Float: Number(process.env.X402_FLOAT_BUDGET ?? 35),
  tradingBankroll: Number(process.env.TRADING_BANKROLL ?? 50),
  maxTxUsdc: Number(process.env.MAX_TX_USDC ?? 5),
  maxDaySpend: Number(process.env.MAX_DAY_SPEND ?? 20),
  maxTradeRiskPct: Number(process.env.MAX_TRADE_RISK_PCT ?? 10),
  dailyStopPct: Number(process.env.DAILY_STOP_PCT ?? 15),
  weeklyStopPct: Number(process.env.WEEKLY_STOP_PCT ?? 30),
};

export const PRICES = {
  "GET /api/summarize": "$0.03",
  "GET /api/github-stats": "$0.02",
  "GET /api/signal-pack": "$0.05",
  "GET /api/readme-audit": "$0.03",
  "POST /api/summarize-batch": "$0.10",
  "GET /api/arb-scan": "$0.05",
  "GET /api/treasury-quote": "$0.02",
};

export const BAZAAR_URLS = (process.env.BAZAAR_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const TRADER_MODE = process.env.TRADER_MODE === "live" ? "live" : "paper";
