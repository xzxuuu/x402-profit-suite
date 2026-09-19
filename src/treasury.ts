import { getDatabase } from "./kernel/database.js";
import { receiptClassificationSummary } from "./kernel/receipt-classifications.js";

// Treasury pilot (Tranche-1 gated): reads Aave v3 Base USDC supply rate onchain,
// quotes paper yield, enforces the funding gate. Moves NO money — there is no
// deposit/withdraw path in this scaffold by design.
const AAVE_POOL_BASE = "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5"; // Aave address book, AaveV3Base POOL
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
for (const [n, a] of [["pool", AAVE_POOL_BASE], ["usdc", USDC_BASE]] as const) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error(`bad ${n} address ${a}`);
}
const GET_RESERVE_DATA = "0x35ea6a75";
const TRANCHE1_EXTERNAL_REVENUE = 500;

async function rpcCall(to: string, data: string): Promise<bigint> {
  const r = await fetch("https://mainnet.base.org", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
  });
  if (!r.ok) throw new Error(`base rpc ${r.status}`);
  const j = (await r.json()) as any;
  if (j.error) throw new Error(`base rpc: ${JSON.stringify(j.error).slice(0, 120)}`);
  return BigInt(j.result as string);
}

export async function aaveUsdcApyPct(): Promise<number> {
  // getReserveData(USDC) -> tuple; currentLiquidityRate is the 2nd uint256 (offset 0x40)
  const asset = USDC_BASE.slice(2).toLowerCase().padStart(64, "0");
  const raw = await fetch("https://mainnet.base.org", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: AAVE_POOL_BASE, data: GET_RESERVE_DATA + asset }, "latest"] }),
  });
  const j = (await raw.json()) as any;
  const hex: string = (j.result as string).slice(2);
  // ReserveData tuple: [configuration, liquidityIndex, currentLiquidityRate, ...]
  const liquidityRateRay = BigInt("0x" + hex.slice(128, 192));
  const pct = Number((liquidityRateRay * 10000n) / 10n ** 27n) / 100;
  if (!(pct > 0 && pct < 50)) throw new Error(`implausible APY ${pct} (pool response changed?)`);
  return Math.round(pct * 100) / 100;
}

export async function treasuryQuote(amountUsdc: number) {
  if (!(amountUsdc > 0 && amountUsdc <= 1_000_000)) throw new Error("amount must be 0–1,000,000");
  const receipts = receiptClassificationSummary(getDatabase());
  const externalRevenue = Number(receipts.eligibleExternalUsdc);
  const apyPct = await aaveUsdcApyPct();
  const yearly = (amountUsdc * apyPct) / 100;
  return {
    venue: "Aave v3 Base USDC (read-only quote)",
    apyPct,
    amountUsdc,
    projectedYearlyUsdc: Math.round(yearly * 100) / 100,
    projectedMonthlyUsdc: Math.round((yearly / 12) * 100) / 100,
    gate: {
      tranche1Target: TRANCHE1_EXTERNAL_REVENUE,
      externalRevenue,
      canFund: receipts.canFund,
      externalRevenueUsdc: receipts.eligibleExternalUsdc,
      note: receipts.basis,
    },
    disclaimer: "Paper quote from onchain rate. Not financial advice.",
  };
}
