export const BASE_NETWORK = "eip155:8453" as const;
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as const;

interface RpcResponse<T> { result?: T; error?: { code?: number; message?: string } }

async function rpc<T>(fetcher: typeof fetch, url: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: cryptoRandomId(), method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Base RPC HTTP ${response.status}`);
  const body = await response.json() as RpcResponse<T>;
  if (body.error || body.result === undefined) throw new Error(`Base RPC ${body.error?.code ?? "error"}: ${body.error?.message ?? "missing result"}`);
  return body.result;
}

function cryptoRandomId(): string {
  // JSON-RPC IDs are not security material; a timestamp keeps this helper
  // browser/Node portable and deterministic callers can replace fetcher.
  return `reconcile-${Date.now().toString(36)}`;
}

function topicAddress(topic: string): string {
  return `0x${topic.slice(-40)}`.toLowerCase();
}

export interface VerifiedBaseSettlement {
  network: typeof BASE_NETWORK;
  txHash: string;
  token: typeof BASE_USDC;
  amountAtomic: string;
  recipient: string;
  blockNumber: string;
  logIndex: string;
  sender: string;
}

export async function verifyBaseSettlement(txHash: string, recipient: string, fetcher: typeof fetch = globalThis.fetch, rpcUrl = "https://mainnet.base.org"): Promise<VerifiedBaseSettlement> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("settlement transaction hash is invalid");
  if (!/^0x[0-9a-fA-F]{40}$/.test(recipient)) throw new Error("settlement recipient is invalid");
  const chainId = await rpc<string>(fetcher, rpcUrl, "eth_chainId", []);
  if (chainId.toLowerCase() !== "0x2105") throw new Error("RPC is not Base mainnet");
  const receipt = await rpc<any>(fetcher, rpcUrl, "eth_getTransactionReceipt", [txHash]);
  if (!receipt || receipt.status !== "0x1") throw new Error("settlement transaction is not confirmed successfully");
  if (String(receipt.transactionHash).toLowerCase() !== txHash.toLowerCase() || !/^0x[0-9a-f]+$/i.test(receipt.blockNumber) || !/^0x[0-9a-f]{64}$/i.test(receipt.blockHash)) throw new Error("settlement receipt identity is invalid");
  const finalized = await rpc<any>(fetcher, rpcUrl, "eth_getBlockByNumber", ["finalized", false]);
  if (!finalized || !/^0x[0-9a-f]+$/i.test(finalized.number) || BigInt(receipt.blockNumber) > BigInt(finalized.number)) throw new Error("settlement is not finalized");
  const canonical = await rpc<any>(fetcher, rpcUrl, "eth_getBlockByNumber", [receipt.blockNumber, false]);
  if (!canonical || String(canonical.hash).toLowerCase() !== receipt.blockHash.toLowerCase() || canonical.number !== receipt.blockNumber) throw new Error("settlement block is not canonical");
  const logs = (receipt.logs ?? []).filter((log: any) => String(log.address).toLowerCase() === BASE_USDC.toLowerCase() && String(log.topics?.[0]).toLowerCase() === TRANSFER_TOPIC);
  const matches = logs.filter((log: any) => topicAddress(String(log.topics?.[2] ?? "")) === recipient.toLowerCase());
  if (matches.length !== 1) throw new Error("settlement has no unique Base USDC transfer to the configured seller");
  const transfer = matches[0];
  if (transfer.removed === true || transfer.topics.length !== 3 || !transfer.topics.slice(1).every((topic: unknown) => typeof topic === "string" && /^0x0{24}[0-9a-f]{40}$/i.test(topic)) || !/^0x[0-9a-f]{64}$/i.test(transfer.data) || !/^0x[0-9a-f]+$/i.test(transfer.logIndex)) throw new Error("settlement transfer log is invalid");
  const amount = BigInt(String(matches[0].data ?? "0x0"));
  if (amount <= 0n || amount > 100_000n) throw new Error("settlement amount exceeds the fixed $0.10 cap");
  return {
    network: BASE_NETWORK,
    txHash: txHash.toLowerCase(),
    token: BASE_USDC,
    amountAtomic: amount.toString(),
    recipient,
    blockNumber: String(receipt.blockNumber ?? ""),
    logIndex: BigInt(transfer.logIndex).toString(),
    sender: topicAddress(transfer.topics[1]),
  };
}
