import { createWalletClient, custom, getAddress, type Hex } from "viem";
import { base, baseSepolia } from "viem/chains";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import {
  COMPUTE_BUDGET_PROGRAM_ADDRESS,
  getDefaultAsset as getSvmDefaultAsset,
  MAX_MEMO_BYTES,
  MEMO_PROGRAM_ADDRESS,
} from "@x402/svm";
import {
  Connection,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import {
  address,
  getBase64EncodedWireTransaction,
  signatureBytes,
} from "@solana/kit";

type PaymentRequirement = PaymentRequirements;
type EthereumProvider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
};
type PhantomProvider = {
  isPhantom?: boolean;
  publicKey: PublicKey | null;
  connect(): Promise<void>;
  signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction>;
};

declare global {
  interface Window {
    ethereum?: EthereumProvider;
    phantom?: { solana?: PhantomProvider };
    solana?: PhantomProvider;
  }
}

const MAX_PAYMENT_ATOMIC_UNITS = 100_000n;
const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOLANA_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
// The Solana Labs public mainnet endpoint currently rejects browser-origin
// JSON-RPC POSTs with HTTP 403. PublicNode is a fixed, read-only RPC boundary
// for browser mint/account/blockhash reads; it does not receive wallet keys.
const SOLANA_RPC_URLS: Record<string, string> = {
  [SOLANA_MAINNET]: "https://solana-rpc.publicnode.com",
  [SOLANA_DEVNET]: "https://api.devnet.solana.com",
};

const paymentNode = document.getElementById("x402-payment-required");
let paymentRequired = {} as PaymentRequired;
let expectedRecipients = { evm: "", solana: "" };
try {
  const embedded = JSON.parse(paymentNode?.textContent ?? "{}") as {
    paymentRequired?: PaymentRequired;
    expectedRecipients?: { evm?: unknown; solana?: unknown };
  };
  paymentRequired = embedded.paymentRequired ?? ({} as PaymentRequired);
  expectedRecipients = {
    evm: typeof embedded.expectedRecipients?.evm === "string" ? embedded.expectedRecipients.evm : "",
    solana: typeof embedded.expectedRecipients?.solana === "string" ? embedded.expectedRecipients.solana : "",
  };
} catch {
  paymentRequired = {} as PaymentRequired;
}

const output = (text: string) => {
  const node = document.getElementById("out");
  if (node) node.textContent = text;
};

function requirementForPage(required: PaymentRequired, rail: "evm" | "solana"): PaymentRequirement {
  if (required.x402Version !== 2) throw new Error("only x402 version 2 is supported");
  const req = (required.accepts ?? []).find((candidate) => candidate.scheme === "exact" && candidate.network.startsWith(rail === "evm" ? "eip155:" : "solana:"));
  if (!req) throw new Error(`no exact ${rail} payment option`);
  if (!/^\d+$/.test(req.amount)) throw new Error("payment amount is malformed");
  const significant = req.amount.replace(/^0+/, "") || "0";
  if (significant.length > 6 || (significant.length === 6 && significant > "100000")) throw new Error("payment exceeds the fixed $0.10 USDC cap");
  const amount = BigInt(significant);
  if (amount <= 0n || amount > MAX_PAYMENT_ATOMIC_UNITS) throw new Error("payment exceeds the fixed $0.10 USDC cap");
  if (!Number.isSafeInteger(req.maxTimeoutSeconds) || req.maxTimeoutSeconds <= 0) throw new Error("payment timeout is invalid");
  if (typeof req.payTo !== "string" || !req.payTo) throw new Error("payment recipient is missing");
  if (!paymentRequired.resource?.url) throw new Error("payment resource is missing");
  const resource = new URL(paymentRequired.resource.url, location.href);
  if (resource.username || resource.password || resource.origin !== location.origin || resource.pathname !== location.pathname || resource.search !== location.search || resource.hash) {
    throw new Error("payment resource does not match this page");
  }
  return req;
}

function selectedRequirement(rail: "evm" | "solana"): PaymentRequirement {
  return requirementForPage(paymentRequired, rail);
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
  if (!expectedRecipients.evm || getAddress(req.payTo) !== getAddress(expectedRecipients.evm)) throw new Error("payment recipient does not match the configured seller");
}

function assertSolanaRequirement(req: PaymentRequirement): void {
  if (req.network !== SOLANA_MAINNET && req.network !== SOLANA_DEVNET) throw new Error("unsupported Solana cluster");
  const expected = getSvmDefaultAsset(req.network);
  if (expected.symbol !== "USDC" || expected.decimals !== 6 || address(req.asset).toString() !== address(expected.asset).toString()) throw new Error("payment asset is not official Solana USDC");
  if (!expectedRecipients.solana || address(req.payTo).toString() !== address(expectedRecipients.solana).toString()) throw new Error("payment recipient does not match the configured seller");
  if (typeof req.extra?.feePayer !== "string") throw new Error("Solana fee payer is missing");
  address(req.extra.feePayer);
}

function solanaRpcUrl(network: string): string {
  const url = SOLANA_RPC_URLS[network];
  if (!url) throw new Error("unsupported Solana cluster");
  return url;
}

function paymentPolicy(req: PaymentRequirement) {
  return (_version: number, requirements: PaymentRequirement[]) => requirements.filter((candidate) =>
    candidate.scheme === req.scheme && candidate.network === req.network && candidate.asset === req.asset && candidate.payTo === req.payTo && candidate.amount === req.amount
  );
}

async function payEvm(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) throw new Error("no browser EVM wallet found");
  const req = selectedRequirement("evm");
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
    const fresh = requirementForPage(freshRequired, "evm");
    if (fresh.network !== req.network || fresh.amount !== req.amount) throw new Error("payment terms changed; refusing to sign");
    assertEvmRequirement(selectedRequirements);
    output("Sign the USDC authorization in your wallet…");
  });
  output("Waiting for the fresh payment requirement…");
  const response = await wrapFetchWithPayment(guardedBrowserFetch, client)(location.href, pageRequestOptions());
  await showPaymentResponse(response);
}

function base64Bytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type RpcAccountInfo = {
  owner: PublicKey;
  data: Uint8Array;
};

const MINT_BASE_SIZE = 82;
const MINT_DECIMALS_OFFSET = 44;
const TOKEN_ACCOUNT_SIZE = 165;
const TOKEN_ACCOUNT_STATE_OFFSET = 108;

function readU64Le(bytes: Uint8Array, offset: number): bigint {
  if (bytes.length < offset + 8) throw new Error("Solana token account data is malformed");
  let value = 0n;
  for (let index = offset + 7; index >= offset; index -= 1) value = (value << 8n) | BigInt(bytes[index] ?? 0);
  return value;
}

function readPublicKey(bytes: Uint8Array, offset: number): PublicKey {
  if (bytes.length < offset + 32) throw new Error("Solana token account data is malformed");
  return new PublicKey(bytes.slice(offset, offset + 32));
}

function readMintDecimals(info: RpcAccountInfo | null, tokenProgram: PublicKey): number {
  if (!info || !info.owner.equals(tokenProgram)) throw new Error("cannot read Solana mint metadata");
  const bytes = new Uint8Array(info.data);
  if (bytes.length < MINT_BASE_SIZE || bytes[MINT_DECIMALS_OFFSET] === undefined) throw new Error("cannot read Solana mint metadata");
  return bytes[MINT_DECIMALS_OFFSET];
}

function readTokenAccount(info: RpcAccountInfo | null, tokenProgram: PublicKey): {
  mint: PublicKey;
  owner: PublicKey;
  amount: bigint;
  state: number;
} {
  if (!info || !info.owner.equals(tokenProgram)) throw new Error("Solana token account uses an unexpected token program");
  const bytes = new Uint8Array(info.data);
  if (bytes.length < TOKEN_ACCOUNT_SIZE || bytes[TOKEN_ACCOUNT_STATE_OFFSET] === undefined) throw new Error("Solana token account data is malformed");
  return {
    mint: readPublicKey(bytes, 0),
    owner: readPublicKey(bytes, 32),
    amount: readU64Le(bytes, 64),
    state: bytes[TOKEN_ACCOUNT_STATE_OFFSET],
  };
}

type SolanaMessageShape = {
  version: string | number;
  header: {
    numRequiredSignatures: number;
    numReadonlySignedAccounts: number;
    numReadonlyUnsignedAccounts: number;
  };
  recentBlockhash: string;
  staticAccountKeys: readonly PublicKey[];
  compiledInstructions: readonly {
    programIdIndex: number;
    accountKeyIndexes: readonly number[];
    data: Uint8Array;
  }[];
  addressTableLookups: readonly {
    accountKey: PublicKey;
    writableIndexes: readonly number[];
    readonlyIndexes: readonly number[];
  }[];
};

const SOLANA_SYSTEM_PROGRAM = new PublicKey("11111111111111111111111111111111");
const SOLANA_COMPUTE_BUDGET_PROGRAM = new PublicKey(COMPUTE_BUDGET_PROGRAM_ADDRESS);
const SOLANA_MEMO_PROGRAM = new PublicKey(MEMO_PROGRAM_ADDRESS);
const SOLANA_ASSOCIATED_TOKEN_PROGRAM = ASSOCIATED_TOKEN_PROGRAM_ID;

function solanaProgramKind(programId: PublicKey): string {
  if (programId.equals(SOLANA_COMPUTE_BUDGET_PROGRAM)) return "compute_budget";
  if (programId.equals(TOKEN_PROGRAM_ID)) return "token";
  if (programId.equals(TOKEN_2022_PROGRAM_ID)) return "token_2022";
  if (programId.equals(SOLANA_ASSOCIATED_TOKEN_PROGRAM)) return "associated_token";
  if (programId.equals(SOLANA_MEMO_PROGRAM)) return "memo";
  if (programId.equals(SOLANA_SYSTEM_PROGRAM)) return "system";
  // Program IDs are public, but keep diagnostics bounded and avoid displaying
  // any transaction/account material in the payment page.
  const encoded = programId.toBase58();
  return `other_program_${encoded.slice(0, 6)}_${encoded.slice(-6)}`;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

function sameNumbers(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameCompiledInstruction(
  leftMessage: SolanaMessageShape,
  left: SolanaMessageShape["compiledInstructions"][number],
  rightMessage: SolanaMessageShape,
  right: SolanaMessageShape["compiledInstructions"][number],
): boolean {
  const leftProgram = leftMessage.staticAccountKeys[left.programIdIndex];
  const rightProgram = rightMessage.staticAccountKeys[right.programIdIndex];
  if (!leftProgram || !rightProgram || !leftProgram.equals(rightProgram)) return false;
  if (left.accountKeyIndexes.length !== right.accountKeyIndexes.length ||
      left.accountKeyIndexes.some((index, position) => {
        const leftKey = leftMessage.staticAccountKeys[index];
        const rightKey = rightMessage.staticAccountKeys[right.accountKeyIndexes[position]!];
        return !leftKey || !rightKey || !leftKey.equals(rightKey);
      })) {
    return false;
  }
  return sameBytes(left.data, right.data);
}

function solanaInstructionChangeKinds(before: SolanaMessageShape, after: SolanaMessageShape): string[] {
  const matchedBefore = new Set<number>();
  const added: string[] = [];
  for (const instruction of after.compiledInstructions) {
    const match = before.compiledInstructions.findIndex((candidate, index) =>
      !matchedBefore.has(index) && sameCompiledInstruction(before, candidate, after, instruction));
    if (match >= 0) {
      matchedBefore.add(match);
      continue;
    }
    const programId = after.staticAccountKeys[instruction.programIdIndex];
    added.push(`added_${programId ? solanaProgramKind(programId) : "other"}_instruction`);
  }
  const removed: string[] = [];
  before.compiledInstructions.forEach((instruction, index) => {
    if (matchedBefore.has(index)) return;
    const programId = before.staticAccountKeys[instruction.programIdIndex];
    removed.push(`removed_${programId ? solanaProgramKind(programId) : "other"}_instruction`);
  });
  return [...new Set([...added, ...removed])];
}

function solanaMessageChangeKind(left: VersionedTransaction["message"], right: VersionedTransaction["message"]): string {
  const before = left as SolanaMessageShape;
  const after = right as SolanaMessageShape;
  const changes: string[] = [];
  if (before.version !== after.version) return "version";
  const headerChanges = [
    before.header.numRequiredSignatures !== after.header.numRequiredSignatures ? "required_signatures" : "",
    before.header.numReadonlySignedAccounts !== after.header.numReadonlySignedAccounts ? "readonly_signed" : "",
    before.header.numReadonlyUnsignedAccounts !== after.header.numReadonlyUnsignedAccounts ? "readonly_unsigned" : "",
  ].filter(Boolean);
  if (headerChanges.length > 0) changes.push(`header_${headerChanges.join("+")}`);
  if (before.recentBlockhash !== after.recentBlockhash) changes.push("recent_blockhash");
  if (before.staticAccountKeys.length !== after.staticAccountKeys.length ||
      before.staticAccountKeys.some((key, index) => !key.equals(after.staticAccountKeys[index]!))) {
    changes.push("account_keys");
  }
  if (before.compiledInstructions.length !== after.compiledInstructions.length) {
    changes.push("instruction_count");
  }
  changes.push(...solanaInstructionChangeKinds(before, after));
  if (before.compiledInstructions.length === after.compiledInstructions.length) {
    for (let index = 0; index < before.compiledInstructions.length; index += 1) {
      const previous = before.compiledInstructions[index]!;
      const current = after.compiledInstructions[index]!;
      const previousProgram = before.staticAccountKeys[previous.programIdIndex];
      const currentProgram = after.staticAccountKeys[current.programIdIndex];
      if (!previousProgram || !currentProgram || !previousProgram.equals(currentProgram)) changes.push("instruction_program");
      if (!sameNumbers(previous.accountKeyIndexes, current.accountKeyIndexes)) changes.push("instruction_accounts");
      if (!sameBytes(previous.data, current.data)) changes.push("instruction_data");
    }
  }
  if (before.addressTableLookups.length !== after.addressTableLookups.length) {
    changes.push("address_table_lookups");
  } else {
    for (let index = 0; index < before.addressTableLookups.length; index += 1) {
      const previous = before.addressTableLookups[index]!;
      const current = after.addressTableLookups[index]!;
      if (!previous.accountKey.equals(current.accountKey) ||
          !sameNumbers(previous.writableIndexes, current.writableIndexes) ||
          !sameNumbers(previous.readonlyIndexes, current.readonlyIndexes)) {
        changes.push("address_table_lookups");
      }
    }
  }
  if (changes.length > 0) return [...new Set(changes)].join("+");
  return "message_encoding";
}

async function assertSellerAta(req: PaymentRequirement, payer: PublicKey): Promise<void> {
  const isDevnet = req.network === SOLANA_DEVNET;
  const connection = new Connection(solanaRpcUrl(req.network), "confirmed");
  const mint = new PublicKey(req.asset);
  const destination = new PublicKey(req.payTo);
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo) throw new Error("cannot read Solana mint metadata");
  const tokenProgram = mintInfo.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : mintInfo.owner.equals(TOKEN_PROGRAM_ID) ? TOKEN_PROGRAM_ID : undefined;
  if (!tokenProgram) throw new Error("unsupported Solana token program");
  if (readMintDecimals(mintInfo, tokenProgram) !== 6) throw new Error("Solana mint precision is not six decimals");
  const destinationAta = await getAssociatedTokenAddress(mint, destination, false, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
  const destinationInfo = await connection.getAccountInfo(destinationAta);
  if (!destinationInfo) throw new Error(`seller USDC account is not provisioned on ${isDevnet ? "devnet" : "mainnet"}`);
  const destinationAccount = readTokenAccount(destinationInfo, tokenProgram);
  if (!destinationAccount.mint.equals(mint) || !destinationAccount.owner.equals(destination) || destinationAccount.state !== 1) {
    throw new Error("seller USDC account is not a valid account for the configured recipient");
  }
  const sourceAta = await getAssociatedTokenAddress(mint, payer, false, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
  const sourceInfo = await connection.getAccountInfo(sourceAta);
  if (!sourceInfo) throw new Error("connected Phantom account has no USDC token account on the selected Solana cluster");
  const sourceAccount = readTokenAccount(sourceInfo, tokenProgram);
  if (!sourceAccount.mint.equals(mint) || !sourceAccount.owner.equals(payer) || sourceAccount.state !== 1) {
    throw new Error("connected Phantom account has an invalid USDC token account on the selected Solana cluster");
  }
  if (sourceAccount.amount < BigInt(req.amount)) {
    throw new Error("connected Phantom account does not have enough USDC for this payment");
  }
}

function phantomSigner(provider: PhantomProvider, payer: PublicKey) {
  const signerAddress = address(payer.toBase58());
  return {
    address: signerAddress,
    signTransactions: async (transactions: readonly { [key: string]: unknown }[]) => {
      const signed = [];
      for (const transaction of transactions) {
        const wire = getBase64EncodedWireTransaction(transaction as never);
        const unsigned = VersionedTransaction.deserialize(base64Bytes(wire));
        const signedTransaction = await provider.signTransaction(unsigned);
        const unsignedMessage = unsigned.message.serialize();
        const signedMessage = signedTransaction.message.serialize();
        if (unsignedMessage.length !== signedMessage.length || unsignedMessage.some((byte, index) => byte !== signedMessage[index])) {
          throw new Error(`wallet changed the Solana transaction while signing (${solanaMessageChangeKind(unsigned.message, signedTransaction.message)})`);
        }
        const signerIndex = Object.keys((transaction as { signatures?: unknown }).signatures ?? {}).indexOf(signerAddress);
        if (signerIndex < 0 || signerIndex >= signedTransaction.signatures.length) throw new Error("wallet signer is not required by the transaction");
        const signature = signedTransaction.signatures[signerIndex];
        if (!signature || signature.every((byte) => byte === 0)) throw new Error("wallet did not return a payer signature");
        signed.push({ [signerAddress]: signatureBytes(signature) });
      }
      return signed;
    },
  };
}

async function paySolana(): Promise<void> {
  const provider = window.phantom?.solana ?? window.solana;
  if (!provider?.isPhantom) throw new Error("install Phantom to pay on Solana");
  const req = selectedRequirement("solana");
  assertSolanaRequirement(req);
  await provider.connect();
  const payer = provider.publicKey;
  if (!payer) throw new Error("Phantom did not expose a public key");
  await assertSellerAta(req, payer);
  const client = x402Client.fromConfig({
    schemes: [{ network: req.network, client: new ExactSvmScheme(phantomSigner(provider, payer), { rpcUrl: solanaRpcUrl(req.network) }) }],
    policies: [paymentPolicy(req)],
    spendControls: { maxAmountPerPayment: "$0.10", allowedAssets: [{ network: req.network, asset: req.asset, maxAmountPerPayment: MAX_PAYMENT_ATOMIC_UNITS.toString() }] },
  });
  client.onBeforePaymentCreation(async ({ paymentRequired: freshRequired, selectedRequirements }) => {
    const fresh = requirementForPage(freshRequired, "solana");
    if (fresh.network !== req.network || fresh.amount !== req.amount) throw new Error("payment terms changed; refusing to sign");
    assertSolanaRequirement(selectedRequirements);
    await assertSellerAta(selectedRequirements, payer);
    output(`Sign the USDC transfer in Phantom… (memo limit ${MAX_MEMO_BYTES} bytes)`);
  });
  output("Waiting for the fresh payment requirement…");
  const response = await wrapFetchWithPayment(guardedBrowserFetch, client)(location.href, pageRequestOptions());
  await showPaymentResponse(response);
}

document.getElementById("pay")?.addEventListener("click", () => {
  payEvm().catch((error) => output(`Failed: ${error instanceof Error ? error.message : String(error)}`));
});
document.getElementById("paysol")?.addEventListener("click", () => {
  paySolana().catch((error) => output(`Solana pay failed: ${error instanceof Error ? error.message : String(error)}`));
});
