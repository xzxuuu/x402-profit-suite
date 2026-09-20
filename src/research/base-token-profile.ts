import { createHash } from "node:crypto";

/** A deliberately narrow, read-only Base mainnet ERC-20 observation adapter. */
export const BASE_TOKEN_PROFILE = {
  chainId: 8453,
  rpcUrl: "https://mainnet.base.org",
  maxRuntimeCodeBytes: 24_576,
  maxResponseBytes: 128 * 1024,
  defaultTimeoutMs: 8_000,
  maxTimeoutMs: 10_000,
  maxTextBytes: 256,
  selectors: {
    name: "0x06fdde03",
    symbol: "0x95d89b41",
    decimals: "0x313ce567",
    totalSupply: "0x18160ddd",
    owner: "0x8da5cb5b",
  },
  eip1967ImplementationSlot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc",
  eip1967BeaconSlot: "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50",
  eip1967AdminSlot: "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103",
} as const;

export const BASE_READ_METHODS = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_call",
] as const;

export type BaseReadMethod = (typeof BASE_READ_METHODS)[number];
export type ReadRpc = (method: BaseReadMethod, params: unknown[]) => Promise<unknown>;

export type UnknownReason = "rpc_error" | "unsupported_or_empty";
export type Observed<T> =
  | { status: "known"; value: T }
  | { status: "unknown"; reason: UnknownReason };

export interface BaseTokenProfile {
  chainId: 8453;
  address: string;
  observedAt: string;
  block: { number: number; hash: string; timestamp: string };
  runtimeCode: { byteLength: number; sha256: string };
  name: Observed<string>;
  symbol: Observed<string>;
  decimals: Observed<number>;
  totalSupplyAtomic: Observed<string>;
  owner: Observed<string>;
  eip1967Implementation: Observed<{ slotValue: string; address: string | null }>;
  eip1967Beacon: Observed<{ slotValue: string; address: string | null }>;
  eip1967Admin: Observed<{ slotValue: string; address: string | null }>;
  limitations: readonly string[];
}

export interface BaseTokenProfileOptions {
  /** Tests may inject a deterministic transport; there is intentionally no URL option. */
  rpc?: ReadRpc;
  now?: () => Date;
  timeoutMs?: number;
}

const LIMITATIONS = [
  "This is a point-in-time, read-only chain observation, not an audit or safety verdict.",
  "It does not establish sellability, transfer taxes, liquidity-pool custody or locks, holder distribution, or market depth.",
  "It does not enumerate all privileged roles, hidden controls, upgrade paths, or implementation behavior.",
  "EIP-1967 implementation and beacon slots are raw values at one block; neither target is fetched or verified, and populated slots do not establish active logic or safety.",
  "Under EIP-1967, the beacon slot is only relevant when the implementation slot is empty; this profile does not call implementation() on a beacon.",
  "The EIP-1967 admin slot is optional and is reported only as a raw address field; effective upgrade authority and access control are not verified.",
  "Runtime bytecode identity does not verify source code, compiler settings, or an audit.",
] as const;

class RpcCallError extends Error {
  constructor() { super("Base RPC call failed"); this.name = "RpcCallError"; }
}

class RpcProtocolError extends Error {
  constructor() { super("Base RPC response was malformed or exceeded a safety bound"); this.name = "RpcProtocolError"; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/i.test(value);
}

function normalizedAddress(value: string): string {
  if (!validAddress(value)) throw new Error("token address must be a non-zero 20-byte hex address");
  return value.toLowerCase();
}

function quantity(value: unknown): number {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value)) throw new RpcProtocolError();
  const parsed = BigInt(value);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) throw new RpcProtocolError();
  const number = Number(parsed);
  if (!Number.isSafeInteger(number) || number < 0) throw new RpcProtocolError();
  return number;
}

function blockTag(value: unknown): value is string {
  return value === "latest" || (typeof value === "string" && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value));
}

function assertReadRequest(method: unknown, params: unknown): asserts method is BaseReadMethod {
  if (typeof method !== "string" || !BASE_READ_METHODS.includes(method as BaseReadMethod) || !Array.isArray(params)) {
    throw new Error("Base RPC read method is not allowed");
  }
  if ((method === "eth_chainId" || method === "eth_blockNumber") && params.length !== 0) throw new Error("Base RPC read parameters are invalid");
  if (method === "eth_getBlockByNumber" && !(params.length === 2 && blockTag(params[0]) && params[1] === false)) throw new Error("Base RPC read parameters are invalid");
  if (method === "eth_getCode" && !(params.length === 2 && validAddress(params[0]) && blockTag(params[1]))) throw new Error("Base RPC read parameters are invalid");
  if (method === "eth_getStorageAt" && !(params.length === 3 && validAddress(params[0]) && (params[1] === BASE_TOKEN_PROFILE.eip1967ImplementationSlot || params[1] === BASE_TOKEN_PROFILE.eip1967BeaconSlot || params[1] === BASE_TOKEN_PROFILE.eip1967AdminSlot) && blockTag(params[2]))) throw new Error("Base RPC read parameters are invalid");
  if (method === "eth_call") {
    const call = params[0];
    const allowedSelectors = Object.values(BASE_TOKEN_PROFILE.selectors) as readonly string[];
    if (!(params.length === 2 && isRecord(call) && Object.keys(call).sort().join(",") === "data,to" && validAddress(call.to) && typeof call.data === "string" && allowedSelectors.includes(call.data) && blockTag(params[1]))) {
      throw new Error("Base RPC read parameters are invalid");
    }
  }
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
      if (size > BASE_TOKEN_PROFILE.maxResponseBytes) {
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

/** Fixed-endpoint, bounded JSON-RPC transport; it never retries or follows redirects. */
export async function baseTokenProfileRpc(
  method: BaseReadMethod,
  params: unknown[],
  fetcher: typeof fetch = globalThis.fetch,
  timeoutMs = BASE_TOKEN_PROFILE.defaultTimeoutMs,
): Promise<unknown> {
  assertReadRequest(method, params);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > BASE_TOKEN_PROFILE.maxTimeoutMs) throw new Error("Base RPC timeout is outside the allowed range");
  let response: Response;
  try {
    response = await fetcher(BASE_TOKEN_PROFILE.rpcUrl, {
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
    if (Object.prototype.hasOwnProperty.call(body, "result") || !isRecord(body.error) || !Number.isSafeInteger(body.error.code) || typeof body.error.message !== "string") throw new RpcProtocolError();
    throw new RpcCallError();
  }
  if (!Object.prototype.hasOwnProperty.call(body, "result")) throw new RpcProtocolError();
  return body.result;
}

function hexData(value: unknown, maxBytes: number, allowEmpty = false): string {
  if (typeof value !== "string" || !/^0x(?:[0-9a-fA-F]{2})*$/.test(value)) throw new RpcProtocolError();
  const bytes = (value.length - 2) / 2;
  if (bytes > maxBytes || (!allowEmpty && bytes === 0)) throw new RpcProtocolError();
  return value.slice(2).toLowerCase();
}

function decodeWord(value: unknown): string | null {
  const data = hexData(value, 64, true);
  if (data.length === 0) return null;
  if (data.length !== 64) throw new RpcProtocolError();
  return data;
}

function decodeUint(value: unknown): bigint | null {
  const word = decodeWord(value);
  return word === null ? null : BigInt(`0x${word}`);
}

function decodeString(value: unknown, maxBytes: number = BASE_TOKEN_PROFILE.maxTextBytes): string | null {
  const data = hexData(value, maxBytes + 96, true);
  if (!data) return null;
  // A few legacy ERC-20s return bytes32 for name/symbol instead of ABI string.
  if (data.length === 64) {
    const bytes = Buffer.from(data, "hex");
    const end = bytes.indexOf(0);
    if (end >= 0 && bytes.subarray(end).some((byte) => byte !== 0)) throw new RpcProtocolError();
    const text = bytes.subarray(0, end < 0 ? bytes.length : end);
    if (text.byteLength > maxBytes) throw new RpcProtocolError();
    try { return new TextDecoder("utf-8", { fatal: true }).decode(text); }
    catch { throw new RpcProtocolError(); }
  }
  if (data.length < 128) throw new RpcProtocolError();
  const offset = BigInt(`0x${data.slice(0, 64)}`);
  if (offset !== 32n) throw new RpcProtocolError();
  const start = Number(offset) * 2;
  if (start + 64 > data.length) throw new RpcProtocolError();
  const length = BigInt(`0x${data.slice(start, start + 64)}`);
  if (length > BigInt(maxBytes)) throw new RpcProtocolError();
  const byteLength = Number(length);
  const textStart = start + 64;
  const textEnd = textStart + byteLength * 2;
  const paddedEnd = textStart + Math.ceil(byteLength / 32) * 64;
  if (textEnd > data.length || paddedEnd > data.length) throw new RpcProtocolError();
  if (/[^0]/.test(data.slice(textEnd, paddedEnd))) throw new RpcProtocolError();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(data.slice(textStart, textEnd), "hex")); }
  catch { throw new RpcProtocolError(); }
}

function parseBlock(value: unknown, expectedNumber: number): { number: number; hash: string; timestamp: number } {
  if (!isRecord(value)) throw new RpcProtocolError();
  const number = quantity(value.number);
  if (number !== expectedNumber || typeof value.hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value.hash)) throw new RpcProtocolError();
  const timestamp = quantity(value.timestamp);
  if (timestamp > 8_640_000_000_000) throw new RpcProtocolError();
  return { number, hash: value.hash.toLowerCase(), timestamp };
}

function hexQuantity(value: number): string { return `0x${value.toString(16)}`; }
function known<T>(value: T): Observed<T> { return { status: "known", value }; }
function unknown(reason: UnknownReason): Observed<never> { return { status: "unknown", reason }; }

async function boundedRead(
  rpc: ReadRpc,
  method: BaseReadMethod,
  params: unknown[],
  timeoutMs: number,
): Promise<unknown> {
  assertReadRequest(method, params);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      rpc(method, params),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new RpcCallError()), timeoutMs); }),
    ]);
  } catch (error) {
    if (error instanceof RpcProtocolError) throw error;
    throw new RpcCallError();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function optionalRead<T>(
  rpc: ReadRpc,
  method: BaseReadMethod,
  params: unknown[],
  timeoutMs: number,
  decode: (value: unknown) => T | null,
): Promise<Observed<T>> {
  let result: unknown;
  try { result = await boundedRead(rpc, method, params, timeoutMs); }
  catch (error) {
    if (error instanceof RpcProtocolError) throw error;
    return unknown("rpc_error");
  }
  const decoded = decode(result);
  return decoded === null ? unknown("unsupported_or_empty") : known(decoded);
}

/**
 * Read a small ERC-20 profile at one pinned Base block. Every state query uses
 * that exact block number, and the header hash is checked again after reads.
 */
export async function profileBaseErc20(rawAddress: string, options: BaseTokenProfileOptions = {}): Promise<BaseTokenProfile> {
  const address = normalizedAddress(rawAddress);
  const rpc = options.rpc ?? ((method, params) => baseTokenProfileRpc(method, params));
  const timeoutMs = options.timeoutMs ?? BASE_TOKEN_PROFILE.defaultTimeoutMs;
  const now = options.now ?? (() => new Date());
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > BASE_TOKEN_PROFILE.maxTimeoutMs) throw new Error("Base RPC timeout is outside the allowed range");

  const chain = quantity(await boundedRead(rpc, "eth_chainId", [], timeoutMs));
  if (chain !== BASE_TOKEN_PROFILE.chainId) throw new Error("Base RPC chain mismatch");
  const head = quantity(await boundedRead(rpc, "eth_blockNumber", [], timeoutMs));
  const pinnedTag = hexQuantity(head);
  const initialHeader = parseBlock(await boundedRead(rpc, "eth_getBlockByNumber", [pinnedTag, false], timeoutMs), head);
  const code = hexData(await boundedRead(rpc, "eth_getCode", [address, pinnedTag], timeoutMs), BASE_TOKEN_PROFILE.maxRuntimeCodeBytes, true);
  const runtimeBytes = Buffer.from(code, "hex");
  if (runtimeBytes.length === 0) throw new Error("Base token address has no runtime code at the pinned block");

  const [name, symbol, decimals, totalSupply, owner, implementation, beacon, admin] = await Promise.all([
    optionalRead(rpc, "eth_call", [{ to: address, data: BASE_TOKEN_PROFILE.selectors.name }, pinnedTag], timeoutMs, (value) => decodeString(value)),
    optionalRead(rpc, "eth_call", [{ to: address, data: BASE_TOKEN_PROFILE.selectors.symbol }, pinnedTag], timeoutMs, (value) => decodeString(value, 64)),
    optionalRead(rpc, "eth_call", [{ to: address, data: BASE_TOKEN_PROFILE.selectors.decimals }, pinnedTag], timeoutMs, (value) => {
      const result = decodeUint(value);
      if (result === null) return null;
      if (result > 255n) throw new RpcProtocolError();
      return Number(result);
    }),
    optionalRead(rpc, "eth_call", [{ to: address, data: BASE_TOKEN_PROFILE.selectors.totalSupply }, pinnedTag], timeoutMs, (value) => {
      const result = decodeUint(value);
      return result === null ? null : result.toString(10);
    }),
    optionalRead(rpc, "eth_call", [{ to: address, data: BASE_TOKEN_PROFILE.selectors.owner }, pinnedTag], timeoutMs, (value) => {
      const word = decodeWord(value);
      if (word === null) return null;
      if (!/^0{24}[0-9a-f]{40}$/.test(word)) throw new RpcProtocolError();
      return `0x${word.slice(24)}`;
    }),
    optionalRead(rpc, "eth_getStorageAt", [address, BASE_TOKEN_PROFILE.eip1967ImplementationSlot, pinnedTag], timeoutMs, (value) => {
      const word = decodeWord(value);
      if (word === null) return null;
      if (!/^0{24}[0-9a-f]{40}$/.test(word)) throw new RpcProtocolError();
      const implementationAddress = word.slice(24);
      return { slotValue: `0x${word}`, address: /^0{40}$/.test(implementationAddress) ? null : `0x${implementationAddress}` };
    }),
    optionalRead(rpc, "eth_getStorageAt", [address, BASE_TOKEN_PROFILE.eip1967BeaconSlot, pinnedTag], timeoutMs, (value) => {
      const word = decodeWord(value);
      if (word === null) return null;
      if (!/^0{24}[0-9a-f]{40}$/.test(word)) throw new RpcProtocolError();
      const beaconAddress = word.slice(24);
      return { slotValue: `0x${word}`, address: /^0{40}$/.test(beaconAddress) ? null : `0x${beaconAddress}` };
    }),
    optionalRead(rpc, "eth_getStorageAt", [address, BASE_TOKEN_PROFILE.eip1967AdminSlot, pinnedTag], timeoutMs, (value) => {
      const word = decodeWord(value);
      if (word === null) return null;
      if (!/^0{24}[0-9a-f]{40}$/.test(word)) throw new RpcProtocolError();
      const adminAddress = word.slice(24);
      return { slotValue: `0x${word}`, address: /^0{40}$/.test(adminAddress) ? null : `0x${adminAddress}` };
    }),
  ]);

  const finalHeader = parseBlock(await boundedRead(rpc, "eth_getBlockByNumber", [pinnedTag, false], timeoutMs), head);
  if (finalHeader.hash !== initialHeader.hash) throw new Error("Base pinned block reorganized during token profile reads");
  const observedAt = now();
  if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) throw new Error("observation clock is invalid");
  return {
    chainId: 8453,
    address,
    observedAt: observedAt.toISOString(),
    block: { number: head, hash: initialHeader.hash, timestamp: new Date(initialHeader.timestamp * 1000).toISOString() },
    runtimeCode: { byteLength: runtimeBytes.byteLength, sha256: createHash("sha256").update(runtimeBytes).digest("hex") },
    name,
    symbol,
    decimals,
    totalSupplyAtomic: totalSupply,
    owner,
    eip1967Implementation: implementation,
    eip1967Beacon: beacon,
    eip1967Admin: admin,
    limitations: LIMITATIONS,
  };
}
