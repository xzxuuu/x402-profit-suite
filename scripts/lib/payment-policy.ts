import { getAddress } from "viem";
import { getDefaultAsset as getEvmDefaultAsset } from "@x402/evm";
import { getDefaultAsset as getSvmDefaultAsset } from "@x402/svm";
import type { PaymentPolicy, SpendControls } from "@x402/core/client";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { address } from "@solana/kit";
import { publicEnv } from "./env.js";

export const MAX_PAYMENT_ATOMIC_UNITS = 100_000n;
export const MAX_PAYMENT_USDC = "$0.10" as const;

export type BuyerNetwork = "base" | "base-sepolia" | "solana" | "solana-devnet";
export type BuyerRail = "evm" | "solana";

export interface NetworkProfile {
  name: BuyerNetwork;
  rail: BuyerRail;
  caip2: `eip155:${number}` | `solana:${string}`;
  mainnet: boolean;
  rpcUrl?: string;
}

const SOL_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" as const;
const SOL_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" as const;

const PROFILES: Record<BuyerNetwork, NetworkProfile> = {
  base: { name: "base", rail: "evm", caip2: "eip155:8453", mainnet: true },
  "base-sepolia": { name: "base-sepolia", rail: "evm", caip2: "eip155:84532", mainnet: false },
  solana: { name: "solana", rail: "solana", caip2: SOL_MAINNET, mainnet: true, rpcUrl: "https://api.mainnet-beta.solana.com" },
  "solana-devnet": { name: "solana-devnet", rail: "solana", caip2: SOL_DEVNET, mainnet: false, rpcUrl: "https://api.devnet.solana.com" },
};

export function getNetworkProfile(name: string): NetworkProfile {
  const profile = PROFILES[name as BuyerNetwork];
  if (!profile) throw new Error("network must be base, base-sepolia, solana, or solana-devnet");
  return profile;
}

export function expectedRecipient(profile: NetworkProfile): string {
  const value = publicEnv(profile.rail === "evm" ? "X402_PAY_TO" : "SOL_PAY_TO");
  if (!value) throw new Error(`missing expected ${profile.rail === "evm" ? "X402_PAY_TO" : "SOL_PAY_TO"}`);
  return value;
}

function expectedAsset(profile: NetworkProfile): { asset: string; decimals: number; symbol: string } {
  return profile.rail === "evm"
    ? getEvmDefaultAsset(profile.caip2)
    : getSvmDefaultAsset(profile.caip2);
}

function sameAsset(profile: NetworkProfile, actual: string, expected: string): boolean {
  if (profile.rail === "evm") {
    try {
      return getAddress(actual) === getAddress(expected);
    } catch {
      return false;
    }
  }
  try {
    return address(actual).toString() === address(expected).toString();
  } catch {
    return false;
  }
}

function sameRecipient(profile: NetworkProfile, actual: string, expected: string): boolean {
  try {
    if (profile.rail === "evm") return getAddress(actual).toLowerCase() === getAddress(expected).toLowerCase();
    return address(actual).toString() === address(expected).toString();
  } catch {
    return false;
  }
}

function assertAmount(amount: unknown): bigint {
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
    throw new Error("payment amount must be an unsigned integer string");
  }
  // Reject over-cap values before converting attacker-controlled decimal text
  // to BigInt. Leading zeroes are harmless, but significant digits are bounded
  // by the fixed six-digit ceiling.
  const significant = amount.replace(/^0+/, "") || "0";
  if (significant.length > 6 || (significant.length === 6 && significant > "100000")) {
    throw new Error("payment amount exceeds the fixed $0.10 USDC cap");
  }
  const value = BigInt(significant);
  if (value <= 0n || value > MAX_PAYMENT_ATOMIC_UNITS) {
    throw new Error("payment amount exceeds the fixed $0.10 USDC cap");
  }
  return value;
}

export function assertSafeTargetUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("target URL is invalid");
  }
  if (url.username || url.password) throw new Error("target URL must not contain userinfo");
  if (url.hash) throw new Error("target URL must not contain a fragment");
  if (url.protocol === "https:") return url;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol === "http:" && loopback) return url;
  throw new Error("target URL must use HTTPS (or loopback HTTP for local tests)");
}

export function assertResourceMatches(target: URL, resourceUrl: unknown): void {
  if (typeof resourceUrl !== "string" || !resourceUrl) throw new Error("payment resource is missing");
  let resource: URL;
  try {
    resource = new URL(resourceUrl);
  } catch {
    throw new Error("payment resource URL is invalid");
  }
  if (resource.username || resource.password || resource.origin !== target.origin || resource.pathname !== target.pathname || resource.search !== target.search || resource.hash) {
    throw new Error("payment resource does not match the requested origin and path");
  }
}

export function assertPaymentRequirement(
  requirement: PaymentRequirements,
  profile: NetworkProfile,
  recipient = expectedRecipient(profile),
): bigint {
  if (requirement.scheme !== "exact") throw new Error("only the exact payment scheme is allowed");
  if (requirement.network !== profile.caip2) throw new Error("payment network does not match the selected network");
  const asset = expectedAsset(profile);
  if (asset.symbol !== "USDC" || asset.decimals !== 6 || !sameAsset(profile, requirement.asset, asset.asset)) {
    throw new Error("payment asset is not the official six-decimal USDC for this network");
  }
  if (!sameRecipient(profile, requirement.payTo, recipient)) {
    throw new Error("payment recipient does not match the configured seller");
  }
  if (!Number.isSafeInteger(requirement.maxTimeoutSeconds) || requirement.maxTimeoutSeconds <= 0) {
    throw new Error("payment timeout is invalid");
  }
  const amount = assertAmount(requirement.amount);
  if (profile.rail === "solana") {
    try {
      address(requirement.payTo);
      if (typeof requirement.extra?.feePayer !== "string") throw new Error("fee payer missing");
      address(requirement.extra.feePayer);
    } catch {
      throw new Error("Solana payment addresses are invalid");
    }
  } else {
    try {
      getAddress(requirement.payTo);
    } catch {
      throw new Error("EVM payment recipient is invalid");
    }
  }
  return amount;
}

export function assertPaymentRequired(
  paymentRequired: PaymentRequired,
  target: URL,
  profile: NetworkProfile,
  recipient = expectedRecipient(profile),
): PaymentRequirements {
  if (paymentRequired.x402Version !== 2) throw new Error("only x402 version 2 is allowed");
  assertResourceMatches(target, paymentRequired.resource?.url);
  const candidates = (paymentRequired.accepts ?? []).filter((requirement) => {
    try {
      assertPaymentRequirement(requirement, profile, recipient);
      return true;
    } catch {
      return false;
    }
  });
  if (candidates.length === 0) throw new Error("no payment requirement passed the selected network, asset, recipient, and amount policy");
  return candidates[0];
}

export function strictPaymentPolicy(profile: NetworkProfile, recipient: string): PaymentPolicy {
  return (x402Version, requirements) => {
    if (x402Version !== 2) return [];
    return requirements.filter((requirement) => {
      try {
        assertPaymentRequirement(requirement, profile, recipient);
        return true;
      } catch {
        return false;
      }
    });
  };
}

export function spendControls(profile: NetworkProfile): SpendControls {
  const asset = expectedAsset(profile);
  return {
    maxAmountPerPayment: MAX_PAYMENT_USDC,
    allowedAssets: [{ network: profile.caip2, asset: asset.asset, maxAmountPerPayment: MAX_PAYMENT_ATOMIC_UNITS.toString() }],
  };
}

export function shortPublicAddress(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export function paymentSummary(requirement: PaymentRequirements, profile: NetworkProfile): string {
  return `network=${profile.name} asset=USDC amountAtomic=${requirement.amount} payTo=${shortPublicAddress(requirement.payTo)}`;
}
