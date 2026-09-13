import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { toClientEvmSigner, ExactEvmScheme } from "@x402/evm";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import {
  assertPaymentRequired,
  assertPaymentRequirement,
  assertSafeTargetUrl,
  expectedRecipient,
  getNetworkProfile,
  paymentSummary,
  spendControls,
  strictPaymentPolicy,
  type BuyerNetwork,
  type BuyerRail,
  type NetworkProfile,
} from "./payment-policy.js";
import { loadSecretEnvForSpend, secretEnv } from "./env.js";
import { assertDestinationAtaExists, loadSolanaSigner } from "./solana.js";
import { safeErrorMessage } from "./log-safe.js";

const MAX_402_BODY_BYTES = 256 * 1024;
const MAX_REQUEST_BODY_BYTES = 256 * 1024;
const MAINNET_CONFIRMATION = "--confirm-mainnet";
const SPEND_FLAG = "--spend";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface BuyerCliOptions {
  url: string;
  network: BuyerNetwork;
  spend: boolean;
  confirmMainnet: boolean;
  method: string;
  body?: string;
}

function usage(rail: BuyerRail): string {
  const command = rail === "evm" ? "paytest" : "paysol";
  const networks = rail === "evm" ? "base|base-sepolia" : "solana|solana-devnet";
  return `Usage: npm run ${command} -- <url> --network ${networks} [--spend] [--confirm-mainnet] [--method GET|POST] [--body-file path]`;
}

export function parseBuyerArgs(argv: string[], rail: BuyerRail): BuyerCliOptions {
  let url = "";
  let network = "";
  let spend = false;
  let confirmMainnet = false;
  let method = "GET";
  let bodyFile = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === SPEND_FLAG) {
      spend = true;
    } else if (arg === MAINNET_CONFIRMATION) {
      confirmMainnet = true;
    } else if (arg === "--network") {
      network = argv[++i] ?? "";
    } else if (arg.startsWith("--network=")) {
      network = arg.slice("--network=".length);
    } else if (arg === "--method") {
      method = (argv[++i] ?? "").toUpperCase();
    } else if (arg.startsWith("--method=")) {
      method = arg.slice("--method=".length).toUpperCase();
    } else if (arg === "--body-file") {
      bodyFile = argv[++i] ?? "";
    } else if (arg.startsWith("--body-file=")) {
      bodyFile = arg.slice("--body-file=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown option ${arg}\n${usage(rail)}`);
    } else if (!url) {
      url = arg;
    } else {
      throw new Error(`unexpected argument ${arg}\n${usage(rail)}`);
    }
  }

  if (!url) throw new Error(usage(rail));
  if (!network) throw new Error(`--network is required\n${usage(rail)}`);
  const profile = getNetworkProfile(network);
  if (profile.rail !== rail) throw new Error(`network ${network} is not valid for the ${rail} buyer`);
  if (confirmMainnet && !spend) throw new Error(`${MAINNET_CONFIRMATION} requires ${SPEND_FLAG}`);
  if (profile.mainnet && spend && !confirmMainnet) throw new Error(`mainnet spending requires ${MAINNET_CONFIRMATION}`);
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("method must be GET, POST, PUT, PATCH, or DELETE");
  if (bodyFile && ["GET", "DELETE"].includes(method)) throw new Error("a request body is not allowed with GET or DELETE");

  let body: string | undefined;
  if (bodyFile) {
    let resolved: string;
    try {
      resolved = realpathSync(path.resolve(process.cwd(), bodyFile));
    } catch {
      throw new Error("--body-file could not be resolved");
    }
    const repoRoot = realpathSync(REPO_ROOT);
    if (!resolved.startsWith(`${repoRoot}${path.sep}`) && resolved !== repoRoot) {
      throw new Error("--body-file must be inside the repository");
    }
    try {
      if (statSync(resolved).size > MAX_REQUEST_BODY_BYTES) throw new Error("request body is too large");
      body = readFileSync(resolved, "utf8");
    } catch (error) {
      if (error instanceof Error && error.message === "request body is too large") throw error;
      throw new Error("--body-file could not be read");
    }
  }
  return { url, network: profile.name, spend, confirmMainnet, method, body };
}

function requestInit(options: BuyerCliOptions): RequestInit {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return { method: options.method, headers, ...(options.body === undefined ? {} : { body: options.body }) };
}

async function readCappedBody(response: Response): Promise<string> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_402_BODY_BYTES) throw new Error("402 response body is too large");
  return new TextDecoder().decode(bytes);
}

/**
 * Transport supplied to @x402/fetch. It preserves Request method/body while
 * forcing redirect refusal for both the unpaid and paid attempts.
 */
export const guardedFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, { ...(init ?? {}), redirect: "error" });
  assertSafeTargetUrl(request.url);
  const response = await globalThis.fetch(request);
  if (response.status >= 300 && response.status < 400) throw new Error("redirect refused");
  return response;
};

export async function parsePaymentRequired(response: Response): Promise<PaymentRequired> {
  if (response.status !== 402) throw new Error(`expected HTTP 402, got ${response.status}`);
  const bodyText = await readCappedBody(response);
  let body: unknown;
  if (bodyText) {
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = undefined;
    }
  }
  const parser = new x402HTTPClient(new x402Client());
  return parser.getPaymentRequiredResponse((name) => response.headers.get(name), body);
}

async function fetchInitialRequirements(target: URL, init: RequestInit): Promise<PaymentRequired> {
  const response = await guardedFetch(target, init);
  return parsePaymentRequired(response);
}

function loadEvmSigner() {
  loadSecretEnvForSpend();
  let key = secretEnv("EVM_PRIVATE_KEY").replace(/^['"]|['"]$/g, "");
  if (/^[0-9a-fA-F]{64}$/.test(key)) key = `0x${key}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("EVM_PRIVATE_KEY must be a 64-hex-character burner key");
  const account = privateKeyToAccount(key as Hex);
  return toClientEvmSigner(account);
}

async function createOfficialClient(
  profile: NetworkProfile,
  target: URL,
  recipient: string,
): Promise<x402Client> {
  const client = profile.rail === "evm"
    ? x402Client.fromConfig({
        schemes: [{ network: profile.caip2, client: new ExactEvmScheme(loadEvmSigner()) }],
        policies: [strictPaymentPolicy(profile, recipient)],
        spendControls: spendControls(profile),
      })
    : x402Client.fromConfig({
        schemes: [{ network: profile.caip2, client: new ExactSvmScheme(await loadSolanaSigner()) }],
        policies: [strictPaymentPolicy(profile, recipient)],
        spendControls: spendControls(profile),
      });

  client.onBeforePaymentCreation(async ({ paymentRequired, selectedRequirements }) => {
    try {
      assertPaymentRequired(paymentRequired, target, profile, recipient);
      assertPaymentRequirement(selectedRequirements, profile, recipient);
      if (profile.rail === "solana") await assertDestinationAtaExists(profile, selectedRequirements);
    } catch (error) {
      return { abort: true, reason: safeErrorMessage(error) };
    }
  });
  return client;
}

export async function runBuyer(rail: BuyerRail, argv: string[]): Promise<void> {
  const options = parseBuyerArgs(argv, rail);
  const profile = getNetworkProfile(options.network);
  const target = assertSafeTargetUrl(options.url);
  const recipient = expectedRecipient(profile);
  const init = requestInit(options);
  const paymentRequired = await fetchInitialRequirements(target, init);
  const selected = assertPaymentRequired(paymentRequired, target, profile, recipient);

  console.log(`402 policy OK ${paymentSummary(selected, profile)} mode=${options.spend ? "spend" : "dry-run"}`);
  if (!options.spend) return;

  // This is deliberately before signer construction. The official client's
  // hook repeats the preflight after its own fresh 402 response.
  if (profile.rail === "solana") await assertDestinationAtaExists(profile, selected);
  const client = await createOfficialClient(profile, target, recipient);
  const fetchWithPayment = wrapFetchWithPayment(guardedFetch, client);
  const response = await fetchWithPayment(target, init);
  if (response.status >= 300 && response.status < 400) throw new Error("redirect refused");
  console.log(`HTTP ${response.status}`);
}
