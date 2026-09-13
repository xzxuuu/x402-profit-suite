import { createHash } from "node:crypto";
import { decodeEventLog, parseAbiItem, toEventSelector, type Hex } from "viem";

// Source ABI pinned to ponsdotdev/ponsfamily commit f2e069c1bf26bde0760446ecce3cf2501cf50846.
// This is a discovery adapter, not a contract audit or an execution adapter.
export const PONS = {
  chainId: 4663,
  rpc: "https://rpc.mainnet.chain.robinhood.com",
  factory: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  sourceCommit: "f2e069c1bf26bde0760446ecce3cf2501cf50846",
  // Observed runtime code on 2026-09-14; NOT independently matched to compiled source.
  codeSha256: "226a042e6d68a69a6038d4fda211925b03eb5299399434b87a7877f79f6e3848",
  weth: "0x0bd7d308f8e1639fab988df18a8011f41eacad73",
  maxBlocks: 500,
  maxLogs: 100,
  confirmations: 12,
} as const;

export const PONS_LAUNCH = parseAbiItem("event TokenLaunched(address indexed token, address indexed curve, address indexed deployer, address pairToken, uint256 launchConfigId, uint256 graduationThreshold)");
const TOPIC = toEventSelector(PONS_LAUNCH);
const METHODS = ["eth_chainId", "eth_blockNumber", "eth_getCode", "eth_getBlockByNumber", "eth_getLogs"] as const;
type ReadMethod = typeof METHODS[number];
export type ReadRpc = (method: ReadMethod, params: unknown[]) => Promise<unknown>;

/** Fixed destination, read methods only, no credentials, redirects, retries or raw errors. */
export async function ponsRpc(method: ReadMethod, params: unknown[], fetcher: typeof fetch = fetch): Promise<unknown> {
  if (!METHODS.includes(method)) throw new Error("Pons RPC method is not allowed");
  const signal = AbortSignal.timeout(10_000);
  let response: Response;
  try {
    response = await fetcher(PONS.rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), redirect: "error", signal });
  } catch { throw new Error("Pons RPC request failed"); }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Pons RPC response unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 512 * 1024) { await reader.cancel(); throw new Error(); }
      chunks.push(part.value);
    }
  } catch { throw new Error("Pons RPC body failed or exceeded the size limit"); }
  let body: any;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Pons RPC returned invalid JSON"); }
  if (!body || typeof body !== "object" || Array.isArray(body) || body.jsonrpc !== "2.0" || body.id !== 1 || body.error || !("result" in body)) throw new Error("Pons RPC returned an invalid envelope or error");
  return body.result;
}

function quantity(value: unknown): number {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value)) throw new Error("invalid RPC quantity");
  const n = Number(BigInt(value));
  if (!Number.isSafeInteger(n)) throw new Error("RPC quantity exceeds safe integer range");
  return n;
}
function hash(value: unknown): string {
  if (typeof value !== "string" || !/^0x[0-9a-f]{64}$/i.test(value)) throw new Error("invalid RPC hash");
  return value.toLowerCase();
}
function hex(n: number): Hex { return `0x${n.toString(16)}`; }
function block(value: any, expected: number): { number: number; hash: string; timestamp: number } {
  if (!value || quantity(value.number) !== expected) throw new Error("RPC block mismatch");
  const timestamp = quantity(value.timestamp);
  if (timestamp > 8_640_000_000_000) throw new Error("invalid block timestamp");
  return { number: expected, hash: hash(value.hash), timestamp };
}

export interface LaunchObservation {
  id: string;
  blockNumber: number;
  blockHash: string;
  blockTime: string;
  transactionHash: string;
  logIndex: number;
  token: string;
  curve: string;
  deployer: string;
  pairToken: string;
  launchConfigId: string;
  graduationThresholdAtomic: string;
  quoteSupported: boolean;
  executionStatus: "disabled";
}

/** One bounded batch. No background loop, paper fills, signing, or database access. */
export async function scanPons(options: { fromBlock?: number; toBlock?: number } = {}, rpc: ReadRpc = ponsRpc, expectedCodeSha256: string = PONS.codeSha256) {
  // RPC and code fingerprint injection are for offline fixtures; the CLI exposes neither.
  const started = Date.now();
  const transport = rpc;
  rpc = async (method, params) => {
    if (Date.now() - started > 45_000) throw new Error("Pons scan deadline exceeded");
    const result = await transport(method, params);
    if (Date.now() - started > 45_000) throw new Error("Pons scan deadline exceeded");
    return result;
  };
  for (const value of [options.fromBlock, options.toBlock]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error("block must be a nonnegative safe integer");
  }
  if (options.fromBlock !== undefined && options.toBlock !== undefined && (options.fromBlock > options.toBlock || options.toBlock - options.fromBlock + 1 > PONS.maxBlocks)) throw new Error("block range must contain 1 to 500 blocks");
  const scanStartedAt = new Date().toISOString();
  if (quantity(await rpc("eth_chainId", [])) !== PONS.chainId) throw new Error("Pons chain mismatch");
  const head = quantity(await rpc("eth_blockNumber", []));
  const safeHead = head - PONS.confirmations;
  const toBlock = options.toBlock ?? safeHead;
  const fromBlock = options.fromBlock ?? Math.max(0, toBlock - PONS.maxBlocks + 1);
  if (toBlock < 0 || toBlock > safeHead || fromBlock > toBlock || toBlock - fromBlock + 1 > PONS.maxBlocks) throw new Error("range exceeds confirmed head or 500-block limit");
  const anchor = block(await rpc("eth_getBlockByNumber", [hex(toBlock), false]), toBlock);
  const code = await rpc("eth_getCode", [PONS.factory, hex(toBlock)]);
  if (typeof code !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(code) || createHash("sha256").update(Buffer.from(code.slice(2), "hex")).digest("hex") !== expectedCodeSha256) throw new Error("Pons factory runtime code differs from pinned observation");
  const raw = await rpc("eth_getLogs", [{ address: PONS.factory, topics: [TOPIC], fromBlock: hex(fromBlock), toBlock: hex(toBlock) }]);
  const observedAt = new Date().toISOString();
  if (!Array.isArray(raw) || raw.length > PONS.maxLogs) throw new Error("Pons log batch invalid or too large; use a smaller block range");
  const blocks = new Map<number, ReturnType<typeof block>>([[toBlock, anchor]]);
  const observations = new Map<string, LaunchObservation>();
  for (const log of raw) {
    if (!log || typeof log.address !== "string" || log.address.toLowerCase() !== PONS.factory || log.removed !== false || !Array.isArray(log.topics) || log.topics.length !== 4 || log.topics[0]?.toLowerCase() !== TOPIC.toLowerCase() || typeof log.data !== "string" || !/^0x[0-9a-f]{192}$/i.test(log.data)) throw new Error("unexpected Pons launch log");
    log.topics.forEach(hash);
    const blockNumber = quantity(log.blockNumber);
    if (blockNumber < fromBlock || blockNumber > toBlock) throw new Error("Pons log outside requested range");
    const blockHash = hash(log.blockHash);
    const transactionHash = hash(log.transactionHash);
    const logIndex = quantity(log.logIndex);
    if (!blocks.has(blockNumber)) blocks.set(blockNumber, block(await rpc("eth_getBlockByNumber", [hex(blockNumber), false]), blockNumber));
    const header = blocks.get(blockNumber)!;
    if (header.hash !== blockHash) throw new Error("Pons log block hash mismatch");
    let args: ReturnType<typeof decodeLaunch>;
    try { args = decodeLaunch(log.data as Hex, log.topics); }
    catch { throw new Error("invalid Pons launch ABI data"); }
    if ([args.token, args.curve, args.deployer].some(address => /^0x0{40}$/.test(address))) throw new Error("invalid zero launch address");
    const id = `${PONS.chainId}:${blockHash}:${logIndex}`;
    const observation: LaunchObservation = {
      id, blockNumber, blockHash, blockTime: new Date(header.timestamp * 1000).toISOString(), transactionHash, logIndex,
      token: args.token.toLowerCase(), curve: args.curve.toLowerCase(), deployer: args.deployer.toLowerCase(), pairToken: args.pairToken.toLowerCase(),
      launchConfigId: args.launchConfigId.toString(), graduationThresholdAtomic: args.graduationThreshold.toString(),
      quoteSupported: ["0x0000000000000000000000000000000000000000", PONS.weth].includes(args.pairToken.toLowerCase()), executionStatus: "disabled",
    };
    if (observations.has(id) && JSON.stringify(observations.get(id)) !== JSON.stringify(observation)) throw new Error("conflicting duplicate Pons log");
    observations.set(id, observation);
  }
  const end = block(await rpc("eth_getBlockByNumber", [hex(toBlock), false]), toBlock);
  if (end.hash !== anchor.hash) throw new Error("Pons range reorganized during scan; retry the same range");
  return {
    schemaVersion: "pons-discovery-v1", chainId: PONS.chainId, factory: PONS.factory, sourceCommit: PONS.sourceCommit,
    deploymentVerification: "observed-code-only" as const, factoryCodeSha256: expectedCodeSha256,
    scanStartedAt, observedAt, completedAt: new Date().toISOString(), head, fromBlock, toBlock, anchorHash: anchor.hash,
    confirmations: PONS.confirmations, nextFromBlock: toBlock + 1, executionStatus: "disabled" as const,
    launches: [...observations.values()].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex),
  };
}

function decodeLaunch(data: Hex, topics: [Hex, ...Hex[]]) {
  return decodeEventLog({ abi: [PONS_LAUNCH], data, topics, strict: true }).args;
}
