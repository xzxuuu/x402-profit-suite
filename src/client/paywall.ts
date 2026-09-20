import { createWalletClient, custom, getAddress, type Hex } from "viem";
import { base, baseSepolia } from "viem/chains";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm";
import { wrapFetchWithPayment } from "@x402/fetch";

type PaymentRequirement = PaymentRequirements;
type EthereumProvider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
};
declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

const MAX_PAYMENT_ATOMIC_UNITS = 100_000n;

const paymentNode = document.getElementById("x402-payment-required");
let paymentRequired = {} as PaymentRequired;
let expectedRecipient = "";
try {
  const embedded = JSON.parse(paymentNode?.textContent ?? "{}") as {
    paymentRequired?: PaymentRequired;
    expectedRecipients?: { evm?: unknown };
  };
  paymentRequired = embedded.paymentRequired ?? ({} as PaymentRequired);
  expectedRecipient = typeof embedded.expectedRecipients?.evm === "string" ? embedded.expectedRecipients.evm : "";
} catch {
  paymentRequired = {} as PaymentRequired;
}

const output = (text: string) => {
  const node = document.getElementById("out");
  if (node) node.textContent = text;
};

function requirementForPage(required: PaymentRequired): PaymentRequirement {
  if (required.x402Version !== 2) throw new Error("only x402 version 2 is supported");
  const req = (required.accepts ?? []).find((candidate) => candidate.scheme === "exact" && candidate.network.startsWith("eip155:"));
  if (!req) throw new Error("no exact Base payment option");
  if (!/^\d+$/.test(req.amount)) throw new Error("payment amount is malformed");
  const significant = req.amount.replace(/^0+/, "") || "0";
  if (significant.length > 6 || (significant.length === 6 && significant > "100000")) throw new Error("payment exceeds the fixed $0.10 USDC cap");
  const amount = BigInt(significant);
  if (amount <= 0n || amount > MAX_PAYMENT_ATOMIC_UNITS) throw new Error("payment exceeds the fixed $0.10 USDC cap");
  if (!Number.isSafeInteger(req.maxTimeoutSeconds) || req.maxTimeoutSeconds <= 0) throw new Error("payment timeout is invalid");
  if (typeof req.payTo !== "string" || !req.payTo) throw new Error("payment recipient is missing");
  if (!required.resource?.url) throw new Error("payment resource is missing");
  const resource = new URL(required.resource.url, location.href);
  if (resource.username || resource.password || resource.origin !== location.origin || resource.pathname !== location.pathname || resource.search !== location.search || resource.hash) {
    throw new Error("payment resource does not match this page");
  }
  return req;
}

function selectedRequirement(): PaymentRequirement {
  return requirementForPage(paymentRequired);
}

function pageRequestOptions(): RequestInit {
  const raw = (document.getElementById("body") as HTMLTextAreaElement | null)?.value.trim() ?? "";
  if (!raw) return { method: "GET", headers: { Accept: "application/json" }, redirect: "error" };
  return {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: raw,
    redirect: "error",
  };
}

const guardedBrowserFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, { ...(init ?? {}), redirect: "error" });
  const target = new URL(request.url);
  if (target.origin !== location.origin || target.pathname !== location.pathname || target.search !== location.search || target.hash) {
    throw new Error("payment request target changed");
  }
  const response = await fetch(request);
  if (response.status >= 300 && response.status < 400) throw new Error("redirect refused");
  return response;
};

function safePaymentFailureReason(response: Response): string {
  const safeCategory = (value: unknown): string => {
    if (typeof value !== "string") return "";
    const protocolCode = value.match(/\b(?:invalid|settle|transaction|insufficient|duplicate|unsupported|network|scheme|payment)_[A-Za-z0-9_.-]{1,159}\b/)?.[0];
    if (protocolCode) return protocolCode;
    if (/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) return value;
    if (/facilitator\s+verify\s+failed/i.test(value)) return "facilitator_verify_failed";
    if (/facilitator\s+settle\s+failed/i.test(value)) return "facilitator_settle_failed";
    if (/no matching payment requirements/i.test(value)) return "no_matching_payment_requirements";
    if (/payment\s+verification\s+failed/i.test(value)) return "payment_verification_failed";
    if (/invalid[^\n]{0,80}payload/i.test(value)) return "invalid_payment_payload";
    return "payment_rejected";
  };
  const settlement = response.headers.get("PAYMENT-RESPONSE") ?? response.headers.get("X-PAYMENT-RESPONSE");
  if (settlement && settlement.length <= 4096) {
    try {
      const decoded = decodePaymentResponseHeader(settlement) as { errorReason?: unknown };
      const category = safeCategory(decoded.errorReason);
      if (category) return category;
    } catch {}
  }
  const required = response.headers.get("PAYMENT-REQUIRED");
  if (required && required.length <= 4096) {
    try {
      const decoded = decodePaymentRequiredHeader(required) as { error?: unknown };
      const category = safeCategory(decoded.error);
      if (category) return category;
    } catch {}
  }
  return "";
}

async function showPaymentResponse(response: Response): Promise<void> {
  if (response.status >= 300 && response.status < 400) throw new Error("redirect refused");
  const body = (await response.text()).slice(0, 2000);
  const reason = safePaymentFailureReason(response);
  const status = response.status === 402 && !reason ? "payment failed without a protocol reason" : reason;
  output(`HTTP ${response.status}${status ? ` ${status}` : ""}${body ? ` ${body}` : ""}`);
}

function assertEvmRequirement(req: PaymentRequirement): void {
  if (req.network !== "eip155:8453" && req.network !== "eip155:84532") throw new Error("unsupported Base network");
  const chainId = Number(req.network.split(":")[1]);
  const expected = chainId === 8453
    ? "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    : "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
  if (getAddress(req.asset) !== getAddress(expected)) throw new Error("payment asset is not official Base USDC");
  if (!expectedRecipient || getAddress(req.payTo) !== getAddress(expectedRecipient)) throw new Error("payment recipient does not match the configured seller");
}

function paymentPolicy(req: PaymentRequirement) {
  return (_version: number, requirements: PaymentRequirement[]) => requirements.filter((candidate) =>
    candidate.scheme === req.scheme && candidate.network === req.network && candidate.asset === req.asset && candidate.payTo === req.payTo && candidate.amount === req.amount
  );
}

async function payEvm(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) throw new Error("no browser EVM wallet found");
  const req = selectedRequirement();
  assertEvmRequirement(req);
  const chainId = Number(req.network.split(":")[1]);
  const chain = chainId === 8453 ? base : baseSepolia;
  await provider.request({ method: "eth_requestAccounts" });
  await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}` }] });
  const wallet = createWalletClient({ chain, transport: custom(provider) });
  const [rawAddress] = await wallet.getAddresses();
  const from = getAddress(rawAddress) as Hex;
  if (await wallet.getChainId() !== chainId) throw new Error("wallet is on the wrong EVM network");
  const signer = {
    address: from,
    signTypedData: (message: { domain: Record<string, unknown>; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> }) =>
      wallet.signTypedData({ account: from, ...message } as never),
  };
  const client = x402Client.fromConfig({
    schemes: [{ network: req.network, client: new ExactEvmScheme(signer) }],
    policies: [paymentPolicy(req)],
    spendControls: { maxAmountPerPayment: "$0.10", allowedAssets: [{ network: req.network, asset: req.asset, maxAmountPerPayment: MAX_PAYMENT_ATOMIC_UNITS.toString() }] },
  });
  client.onBeforePaymentCreation(async ({ paymentRequired: freshRequired, selectedRequirements }) => {
    const fresh = requirementForPage(freshRequired);
    if (fresh.network !== req.network || fresh.amount !== req.amount) throw new Error("payment terms changed; refusing to sign");
    assertEvmRequirement(selectedRequirements);
    output("Sign the USDC authorization in your wallet…");
  });
  output("Waiting for the fresh payment requirement…");
  const response = await wrapFetchWithPayment(guardedBrowserFetch, client)(location.href, pageRequestOptions());
  await showPaymentResponse(response);
}

document.getElementById("pay")?.addEventListener("click", () => {
  payEvm().catch((error) => output(`Failed: ${error instanceof Error ? error.message : String(error)}`));
});
