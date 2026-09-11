// Official-stack buyer self-test. RUN LOCALLY ONLY — your key never leaves your machine.
// Usage: EVM_PRIVATE_KEY=0x... npx tsx scripts/pay-official.ts "https://.../api/github-stats?repo=coinbase/x402"
// Pays with the REAL @x402/fetch + ExactEvmScheme stack. If this 200s and the
// browser paywall 402s, the bug is in src/paywall.ts. If this also 402s, the
// cause is account/chain/funds state, not our code.
import "dotenv/config";
import { privateKeyToAccount } from "viem/accounts";
import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm";
import { wrapFetchWithPayment } from "@x402/fetch";

let key = (process.env.EVM_PRIVATE_KEY ?? "").trim().replace(/^["']|["']$/g, "");
if (/^[0-9a-fA-F]{64}$/.test(key)) key = "0x" + key;
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("EVM_PRIVATE_KEY must be the 64-hex-char burner key (0x prefix optional). Got length " + key.length + ". Never share it.");
  process.exit(1);
}
const url = process.argv[2];
if (!url) {
  console.error("Usage: EVM_PRIVATE_KEY=0x... npx tsx scripts/pay-official.ts <url>");
  process.exit(1);
}

const account = privateKeyToAccount(key);
console.log("paying from", account.address);
const client = new x402Client();
client.register("eip155:8453", new ExactEvmScheme(account as any));
const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, client as any);
const r = await (fetchWithPayment as any)(url);
console.log("HTTP", r.status);
console.log((await r.text()).slice(0, 500));
