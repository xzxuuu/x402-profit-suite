import { config as loadDotenv } from "dotenv";

// Security tests use synthetic process.env values and must not read a real
// credential-bearing checkout .env. Normal development/production loads it.
if (process.env.NODE_ENV !== "test") loadDotenv();

// Fail-closed configuration (Codex #6, #7): invalid values throw at import,
// production startup aborts without complete valid credentials.

function num(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new Error(`[config] ${name}=${JSON.stringify(raw)} invalid (want finite ${min}–${max})`);
  }
  return v;
}

export const PORT = num("PORT", 8402, 1, 65535);
export const PAY_TO = (process.env.X402_PAY_TO ?? "") as `0x${string}`;
export const SOL_PAY_TO = (process.env.SOL_PAY_TO ?? "") as string;
export const HAS_SOL_PAY_TO = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(SOL_PAY_TO);
export const VALID_EVM_PAY_TO = /^0x[0-9a-fA-F]{40}$/.test(PAY_TO);
if (process.env.X402_PAY_TO && !VALID_EVM_PAY_TO) {
  throw new Error("[config] X402_PAY_TO malformed (want 0x + 40 hex)");
}
if (process.env.SOL_PAY_TO && !HAS_SOL_PAY_TO) {
  throw new Error("[config] SOL_PAY_TO malformed (want base58 pubkey)");
}

const rawEnv = process.env.X402_ENV ?? "development";
if (rawEnv !== "development" && rawEnv !== "production") {
  throw new Error(`[config] X402_ENV=${JSON.stringify(rawEnv)} invalid (want development|production)`);
}
export const ENV = rawEnv;
// Base is the current public rail; the optional second rail remains gated by
// its receiving-address configuration for separately verified re-enablement.
export const SOL_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const SOL_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const NETWORKS = (
  ENV === "production" ? ["eip155:8453", SOL_MAINNET] : ["eip155:84532", SOL_DEVNET]
).filter((n) => (n.startsWith("solana:") ? HAS_SOL_PAY_TO : true));
export const HAS_SELLER_KEYS =
  Boolean(process.env.CDP_API_KEY_ID) &&
  Boolean(process.env.CDP_API_KEY_SECRET) &&
  VALID_EVM_PAY_TO;

export const HAS_BUYER_KEYS =
  Boolean(process.env.CDP_API_KEY_ID) &&
  Boolean(process.env.CDP_API_KEY_SECRET) &&
  Boolean(process.env.CDP_WALLET_SECRET);

export const BUDGETS = {
  ops: num("OPS_BUDGET", 15, 0, 1_000_000),
  x402Float: num("X402_FLOAT_BUDGET", 35, 0, 1_000_000),
  tradingBankroll: num("TRADING_BANKROLL", 50, 0, 1_000_000),
  maxTxUsdc: num("MAX_TX_USDC", 5, 0, 1_000_000),
  maxDaySpend: num("MAX_DAY_SPEND", 20, 0, 1_000_000),
  maxTradeRiskPct: num("MAX_TRADE_RISK_PCT", 10, 0, 100),
  dailyStopPct: num("DAILY_STOP_PCT", 15, 0, 100),
  weeklyStopPct: num("WEEKLY_STOP_PCT", 30, 0, 100),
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

const rawTrader = process.env.TRADER_MODE ?? "paper";
if (rawTrader !== "paper" && rawTrader !== "live") {
  throw new Error(`[config] TRADER_MODE=${JSON.stringify(rawTrader)} invalid (want paper|live)`);
}
export const TRADER_MODE = rawTrader;
