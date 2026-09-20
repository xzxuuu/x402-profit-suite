import { createHash } from "node:crypto";
import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import type { Address } from "@solana/kit";

/** Fixed, read-only Solana mainnet observation for an owner-supplied exact mint. */
export const PUMP_FUN_MINT_PROFILE = {
  rpcUrl: "https://api.mainnet.solana.com",
  pumpProgramId: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
  tokenProgramId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  token2022ProgramId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  maxResponseBytes: 128 * 1024,
  maxAccountBytes: 16 * 1024,
  defaultTimeoutMs: 8_000,
  maxTimeoutMs: 10_000,
  curveDiscriminator: [23, 183, 248, 55, 96, 216, 172, 96],
  curvePrefixBytes: 49,
  quoteMintEndOffset: 115,
  schemaVersion: "pumpfun-mint-profile-v1",
} as const;

export type SolanaReadMethod = "getMultipleAccounts";
export type ReadSolanaRpc = (method: SolanaReadMethod, params: unknown[]) => Promise<unknown>;
type Observed<T> = { status: "observed"; value: T } | { status: "unknown"; reason: string };

export interface PumpFunMintProfile {
  schemaVersion: typeof PUMP_FUN_MINT_PROFILE.schemaVersion;
  chain: "solana-mainnet";
  source: "Solana mainnet JSON-RPC getMultipleAccounts";
  sourceUrl: string;
  commitment: "finalized";
  observedAt: string;
  contextSlot: number;
  mint: string;
  pumpProgramId: string;
  bondingCurveAddress: string;
  pumpStatus: "confirmed_open_curve" | "confirmed_complete_curve" | "not_confirmed";
  mintAccount: {
    status: "observed" | "not_found" | "unrecognized";
    ownerProgram: string | null;
    tokenProgram: "spl-token" | "token-2022" | null;
    dataLength: number | null;
    sha256: string | null;
    fields: {
      initialized: Observed<boolean>;
      decimals: Observed<number>;
      supplyAtomic: Observed<string>;
      mintAuthority: Observed<string | null>;
      freezeAuthority: Observed<string | null>;
    };
    extensions: "none" | "present_unparsed" | "unknown";
    reason: string | null;
  };
  bondingCurve: {
    status: "observed" | "not_found" | "unrecognized";
    ownerProgram: string | null;
    dataLength: number | null;
    sha256: string | null;
    complete: Observed<boolean>;
    quoteMint: Observed<string | null>;
    reservesAtomic: Observed<{
      virtualToken: string;
      virtualQuote: string;
      realToken: string;
      realQuote: string;
      tokenSupply: string;
    }> | null;
    reason: string | null;
  };
  decoder: {
    version: "pump-bonding-curve-stable-prefix-v1";
    officialIdlAccountDiscriminator: string;
    officialProgramDocumentation: string;
    limitations: string[];
  };
  limitations: string[];
}

export interface PumpFunMintProfileDependencies {
  rpc?: ReadSolanaRpc;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

const PUMP_PROGRAM = address(PUMP_FUN_MINT_PROFILE.pumpProgramId);
const TOKEN_PROGRAMS = new Map<string, "spl-token" | "token-2022">([
  [PUMP_FUN_MINT_PROFILE.tokenProgramId, "spl-token"],
  [PUMP_FUN_MINT_PROFILE.token2022ProgramId, "token-2022"],
]);
const ADDRESS_DECODER = getAddressDecoder();
const ADDRESS_ENCODER = getAddressEncoder();
const EXPECTED_CURVE_DISCRIMINATOR = Buffer.from(PUMP_FUN_MINT_PROFILE.curveDiscriminator);
const PUMP_PROGRAM_DOCUMENTATION = "https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md";
const PUMP_IDL = "https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json";

class RpcCallError extends Error {
  constructor() { super("Solana mainnet RPC call failed"); this.name = "RpcCallError"; }
}

class RpcProtocolError extends Error {
  constructor() { super("Solana mainnet RPC response was malformed or exceeded a safety bound"); this.name = "RpcProtocolError"; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeMint(value: string): Address {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) throw new Error("Pump mint must be one valid Solana address");
  let normalized: Address;
  try { normalized = address(value); }
  catch { throw new Error("Pump mint must be one valid Solana address"); }
  const bytes = ADDRESS_ENCODER.encode(normalized);
  if (bytes.byteLength !== 32 || bytes.every((byte) => byte === 0)) throw new Error("Pump mint must be one non-zero 32-byte Solana address");
  return normalized;
}

async function assertRpcRequest(method: unknown, params: unknown): Promise<void> {
  if (method !== "getMultipleAccounts" || !Array.isArray(params) || params.length !== 2 || !Array.isArray(params[0]) || params[0].length !== 2 || !isRecord(params[1])) {
    throw new Error("Solana RPC read method or parameters are not allowed");
  }
  if (Object.keys(params[1]).sort().join(",") !== "commitment,encoding" || params[1].commitment !== "finalized" || params[1].encoding !== "base64") {
    throw new Error("Solana RPC read commitment or encoding is not allowed");
  }
  if (typeof params[0][0] !== "string" || typeof params[0][1] !== "string") throw new Error("Solana RPC account address is invalid");
  const mint = normalizeMint(params[0][0]);
  const requestedCurve = normalizeMint(params[0][1]);
  if (requestedCurve !== await deriveBondingCurve(mint)) throw new Error("Solana RPC account pair must be the exact mint and its derived Pump curve");
}

async function readBoundedBody(response: Response): Promise<string> {
  if (!response.body) throw new RpcCallError();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > PUMP_FUN_MINT_PROFILE.maxResponseBytes) {
        await reader.cancel().catch(() => {});
        throw new RpcProtocolError();
      }
      chunks.push(part.value);
    }
  } catch (error) {
    if (error instanceof RpcProtocolError) throw error;
    throw new RpcCallError();
  }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); }
  catch { throw new RpcProtocolError(); }
}

/** Fixed-host POST transport; no arbitrary URL, method, account list, redirect, or write RPC is accepted. */
export async function pumpFunMintProfileRpc(
  method: SolanaReadMethod,
  params: unknown[],
  fetcher: typeof fetch = globalThis.fetch,
  timeoutMs: number = PUMP_FUN_MINT_PROFILE.defaultTimeoutMs,
): Promise<unknown> {
  await assertRpcRequest(method, params);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > PUMP_FUN_MINT_PROFILE.maxTimeoutMs) throw new Error("Solana RPC timeout is outside the allowed range");
  let response: Response;
  try {
    response = await fetcher(PUMP_FUN_MINT_PROFILE.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new RpcCallError();
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new RpcCallError();
  }
  const text = await readBoundedBody(response);
  let body: unknown;
  try { body = JSON.parse(text) as unknown; }
  catch { throw new RpcProtocolError(); }
  if (!isRecord(body) || body.jsonrpc !== "2.0" || body.id !== 1) throw new RpcProtocolError();
  if ("error" in body) {
    if (Object.hasOwn(body, "result") || !isRecord(body.error) || !Number.isSafeInteger(body.error.code) || typeof body.error.message !== "string") throw new RpcProtocolError();
    throw new RpcCallError();
  }
  if (!Object.hasOwn(body, "result")) throw new RpcProtocolError();
  return body.result;
}

async function deriveBondingCurve(mint: Address): Promise<Address> {
  const [derived] = await getProgramDerivedAddress({
    programAddress: PUMP_PROGRAM,
    seeds: ["bonding-curve", ADDRESS_ENCODER.encode(mint)],
  });
  return derived;
}

interface AccountData {
  owner: string;
  bytes: Buffer;
}

function decodeAccount(value: unknown): AccountData | null {
  if (value === null) return null;
  if (!isRecord(value) || value.executable !== false || typeof value.owner !== "string" || !Number.isSafeInteger(value.lamports) || (value.lamports as number) < 0 || !Array.isArray(value.data) || value.data.length !== 2 || value.data[1] !== "base64" || typeof value.data[0] !== "string") {
    throw new RpcProtocolError();
  }
  try { address(value.owner); }
  catch { throw new RpcProtocolError(); }
  const encoded = value.data[0];
  if (encoded.length > Math.ceil(PUMP_FUN_MINT_PROFILE.maxAccountBytes / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new RpcProtocolError();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > PUMP_FUN_MINT_PROFILE.maxAccountBytes || bytes.toString("base64") !== encoded) throw new RpcProtocolError();
  return { owner: value.owner, bytes };
}

function parseContext(value: unknown): { slot: number; accounts: [AccountData | null, AccountData | null] } {
  if (!isRecord(value) || !isRecord(value.context) || !Number.isSafeInteger(value.context.slot) || (value.context.slot as number) < 1 || !Array.isArray(value.value) || value.value.length !== 2) throw new RpcProtocolError();
  return { slot: value.context.slot as number, accounts: [decodeAccount(value.value[0]), decodeAccount(value.value[1])] };
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const unknown = <T>(reason: string): Observed<T> => ({ status: "unknown", reason });
const observed = <T>(value: T): Observed<T> => ({ status: "observed", value });

function readCOptionPublicKey(bytes: Buffer, optionOffset: number, keyOffset: number): string | null {
  const option = bytes.readUInt32LE(optionOffset);
  const key = bytes.subarray(keyOffset, keyOffset + 32);
  if (option === 0 && key.every((byte) => byte === 0)) return null;
  if (option !== 1) throw new RpcProtocolError();
  return ADDRESS_DECODER.decode(key);
}

function decodeMint(account: AccountData | null): PumpFunMintProfile["mintAccount"] {
  if (!account) return { status: "not_found", ownerProgram: null, tokenProgram: null, dataLength: null, sha256: null, fields: { initialized: unknown("mint_account_not_found"), decimals: unknown("mint_account_not_found"), supplyAtomic: unknown("mint_account_not_found"), mintAuthority: unknown("mint_account_not_found"), freezeAuthority: unknown("mint_account_not_found") }, extensions: "unknown", reason: "No account was returned for the supplied mint at the finalized context slot." };
  const tokenProgram = TOKEN_PROGRAMS.get(account.owner) ?? null;
  const base = { ownerProgram: account.owner, tokenProgram, dataLength: account.bytes.length, sha256: digest(account.bytes) };
  if (!tokenProgram) return { ...base, status: "unrecognized", fields: { initialized: unknown("owner_is_not_an_allowlisted_token_program"), decimals: unknown("owner_is_not_an_allowlisted_token_program"), supplyAtomic: unknown("owner_is_not_an_allowlisted_token_program"), mintAuthority: unknown("owner_is_not_an_allowlisted_token_program"), freezeAuthority: unknown("owner_is_not_an_allowlisted_token_program") }, extensions: "unknown", reason: "The mint account is not owned by the SPL Token or Token-2022 program." };
  if (account.bytes.length < 82) return { ...base, status: "unrecognized", fields: { initialized: unknown("mint_layout_shorter_than_base"), decimals: unknown("mint_layout_shorter_than_base"), supplyAtomic: unknown("mint_layout_shorter_than_base"), mintAuthority: unknown("mint_layout_shorter_than_base"), freezeAuthority: unknown("mint_layout_shorter_than_base") }, extensions: "unknown", reason: "The account is shorter than the documented 82-byte SPL mint base layout." };

  try {
    const initializedByte = account.bytes[45]!;
    if (initializedByte !== 0 && initializedByte !== 1) throw new RpcProtocolError();
    const fields = {
      initialized: observed(initializedByte === 1),
      decimals: observed(account.bytes[44]!),
      supplyAtomic: observed(account.bytes.readBigUInt64LE(36).toString()),
      mintAuthority: observed(readCOptionPublicKey(account.bytes, 0, 4)),
      freezeAuthority: observed(readCOptionPublicKey(account.bytes, 46, 50)),
    };
    return { ...base, status: "observed", fields, extensions: account.bytes.length === 82 ? "none" : "present_unparsed", reason: account.bytes.length > 82 ? "The stable mint base layout was read; Token-2022 or trailing extensions, if present, were not decoded." : null };
  } catch (error) {
    if (!(error instanceof RpcProtocolError)) throw error;
    return { ...base, status: "unrecognized", fields: { initialized: unknown("mint_layout_invalid"), decimals: unknown("mint_layout_invalid"), supplyAtomic: unknown("mint_layout_invalid"), mintAuthority: unknown("mint_layout_invalid"), freezeAuthority: unknown("mint_layout_invalid") }, extensions: "unknown", reason: "The mint account owner was recognized, but its base layout or authority option fields were invalid." };
  }
}

function decodeBondingCurve(account: AccountData | null): PumpFunMintProfile["bondingCurve"] {
  if (!account) return { status: "not_found", ownerProgram: null, dataLength: null, sha256: null, complete: unknown("bonding_curve_not_found"), quoteMint: unknown("bonding_curve_not_found"), reservesAtomic: null, reason: "No account was returned for the derived bonding-curve address at the finalized context slot." };
  const base = { ownerProgram: account.owner, dataLength: account.bytes.length, sha256: digest(account.bytes) };
  if (account.owner !== PUMP_FUN_MINT_PROFILE.pumpProgramId) return { ...base, status: "unrecognized", complete: unknown("owner_is_not_pump_program"), quoteMint: unknown("owner_is_not_pump_program"), reservesAtomic: null, reason: "The derived address is not owned by the official Pump program." };
  if (account.bytes.length < PUMP_FUN_MINT_PROFILE.curvePrefixBytes || !account.bytes.subarray(0, 8).equals(EXPECTED_CURVE_DISCRIMINATOR)) {
    return { ...base, status: "unrecognized", complete: unknown("curve_discriminator_or_layout_unrecognized"), quoteMint: unknown("curve_discriminator_or_layout_unrecognized"), reservesAtomic: null, reason: "The account is Pump-program-owned but does not match the pinned BondingCurve discriminator and stable prefix." };
  }
  const completeByte = account.bytes[48]!;
  if (completeByte !== 0 && completeByte !== 1) return { ...base, status: "unrecognized", complete: unknown("curve_boolean_invalid"), quoteMint: unknown("curve_boolean_invalid"), reservesAtomic: null, reason: "The BondingCurve completion flag is outside its supported encoding." };

  const complete = completeByte === 1;
  let quoteMint: Observed<string | null>;
  if (account.bytes.length >= PUMP_FUN_MINT_PROFILE.quoteMintEndOffset) {
    const quoteMintBytes = account.bytes.subarray(83, 115);
    quoteMint = observed(quoteMintBytes.every((byte) => byte === 0) ? null : ADDRESS_DECODER.decode(quoteMintBytes));
  } else {
    quoteMint = unknown("quote_mint_not_present_in_observed_layout");
  }
  const reservesAtomic = complete ? null : observed({
    virtualToken: account.bytes.readBigUInt64LE(8).toString(),
    virtualQuote: account.bytes.readBigUInt64LE(16).toString(),
    realToken: account.bytes.readBigUInt64LE(24).toString(),
    realQuote: account.bytes.readBigUInt64LE(32).toString(),
    tokenSupply: account.bytes.readBigUInt64LE(40).toString(),
  });
  return {
    ...base,
    status: "observed",
    complete: observed(complete),
    quoteMint,
    reservesAtomic,
    reason: complete ? "The curve completion flag is true. Reserve values are omitted; migration and post-graduation pool state were not checked." : account.bytes.length > PUMP_FUN_MINT_PROFILE.curvePrefixBytes ? "Stable-prefix reserves are raw atomic values at this slot, not a quoted price; trailing account fields were not decoded." : "Stable-prefix reserves are raw atomic values at this slot, not a quoted price. This legacy layout does not expose quote mint in the decoded prefix.",
  };
}

function parseDate(now: (() => Date) | undefined): Date {
  const value = (now ?? (() => new Date()))();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("Pump mint profile observation time is invalid");
  return value;
}

/**
 * One exact-mint, finalized Solana observation. It reads the mint and derived
 * Pump curve together at one context slot; it never fetches metadata URLs,
 * markets, holder lists, transactions, or trade instructions.
 */
export async function profilePumpFunMint(value: string, dependencies: PumpFunMintProfileDependencies = {}): Promise<PumpFunMintProfile> {
  const mint = normalizeMint(value);
  const curve = await deriveBondingCurve(mint);
  const params: unknown[] = [[mint, curve], { commitment: "finalized", encoding: "base64" }];
  const result = await (dependencies.rpc ?? ((method, request) => pumpFunMintProfileRpc(method, request, dependencies.fetch, dependencies.timeoutMs)))("getMultipleAccounts", params);
  const context = parseContext(result);
  const mintAccount = decodeMint(context.accounts[0]);
  const bondingCurve = decodeBondingCurve(context.accounts[1]);
  const mintInitialized = mintAccount.fields.initialized.status === "observed" && mintAccount.fields.initialized.value;
  const pumpStatus = mintAccount.status === "observed" && mintInitialized && bondingCurve.status === "observed"
    ? bondingCurve.complete.status === "observed" && bondingCurve.complete.value ? "confirmed_complete_curve" : bondingCurve.complete.status === "observed" ? "confirmed_open_curve" : "not_confirmed"
    : "not_confirmed";
  return {
    schemaVersion: PUMP_FUN_MINT_PROFILE.schemaVersion,
    chain: "solana-mainnet",
    source: "Solana mainnet JSON-RPC getMultipleAccounts",
    sourceUrl: PUMP_FUN_MINT_PROFILE.rpcUrl,
    commitment: "finalized",
    observedAt: parseDate(dependencies.now).toISOString(),
    contextSlot: context.slot,
    mint,
    pumpProgramId: PUMP_FUN_MINT_PROFILE.pumpProgramId,
    bondingCurveAddress: curve,
    pumpStatus,
    mintAccount,
    bondingCurve,
    decoder: {
      version: "pump-bonding-curve-stable-prefix-v1",
      officialIdlAccountDiscriminator: EXPECTED_CURVE_DISCRIMINATOR.toString("hex"),
      officialProgramDocumentation: PUMP_PROGRAM_DOCUMENTATION,
      limitations: [
        "The Pump bonding-curve account may grow. Only the stable five-u64-plus-completion prefix is decoded; appended fields are ignored except quoteMint when its documented offset is present.",
        `Field order and PDA seeds follow Pump's published program documentation and IDL (${PUMP_IDL}); deployed program behavior was not simulated or audited.`,
        "No metadata URI, market API, holder distribution, transactions, fees, sellability, or post-graduation pool is fetched.",
      ],
    },
    limitations: [
      "A matching finalized Pump bonding-curve PDA and SPL mint owner are descriptive provenance only, not a token safety or investment assessment.",
      "Solana public RPC is a shared read endpoint without a production service guarantee; the observation is one provider response at one finalized context slot.",
      "Mint extensions are not decoded. A freeze or mint authority value does not by itself establish effective control or holder protection.",
      "No price, return, APR/APY, liquidity depth, holder concentration, or trade recommendation is produced.",
      "A complete curve does not prove migration; post-graduation pool state is not checked.",
    ],
  };
}
