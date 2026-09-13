// Robinhood Chain scaffold — TESTNET ONLY. No mainnet money movement.
// Mainnet 4663 uses USDG (Paxos, EIP-3009 domain {Global Dollar, 1, 4663}),
// NOT USDC. CDP facilitator does not support 4663 → thirdweb/PayAI/Dexter
// or self-hosted facilitator required at mainnet cutover. Nothing here signs,
// sends, or funds anything: read-only chain status + constants + checklist.
import { safeErrorMessage } from "../kernel/log-safe.js";
export const RHC = {
  mainnet: { chainId: 4663, rpc: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://robinhoodchain.blockscout.com" },
  testnet: { chainId: 46630, rpc: "https://rpc.testnet.chain.robinhood.com", explorer: "https://explorer.testnet.chain.robinhood.com" },
  usdgEip3009Domain: (chainId: number) => ({ name: "Global Dollar", version: "1", chainId }),
  facilitators: ["thirdweb (170+ EVM)", "PayAI (multi-network, keyless)", "Dexter (free, keyless)", "self-hosted"],
  mainnetCutover: [
    "pick facilitator + confirm USDG support on 4663",
    "fund test wallet with USDG (never ops capital)",
    "serve testnet 402 on 46630, complete paid loop",
    "1inch cross-chain path verified for moving profits out",
    "risk sign-off: RHC is a separate sleeve with its own stop",
  ],
};

async function rpc(chain: { rpc: string }, method: string, params: unknown[] = []): Promise<any> {
  const r = await fetch(chain.rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!r.ok) throw new Error(`rhc rpc ${r.status}`);
  const j = (await r.json()) as any;
  if (j.error) throw new Error(`rhc rpc: ${JSON.stringify(j.error).slice(0, 120)}`);
  return j.result;
}

async function main() {
  const cmd = process.argv[2] ?? "status";
  if (cmd === "status") {
    for (const [name, chain] of Object.entries({ testnet: RHC.testnet, mainnet: RHC.mainnet })) {
      try {
        const [idHex, blockHex] = await Promise.all([
          rpc(chain, "eth_chainId"),
          rpc(chain, "eth_blockNumber"),
        ]);
        const id = parseInt(idHex, 16);
        const expect = name === "testnet" ? 46630 : 4663;
        console.log(`${name}: chainId=${id} ${id === expect ? "OK" : `MISMATCH(want ${expect})`} block=${parseInt(blockHex, 16)}`);
      } catch (e) {
        console.log(`${name}: UNREACHABLE (${safeErrorMessage(e).slice(0, 80)})`);
      }
    }
    console.log("facilitators:", RHC.facilitators.join(" | "));
    console.log("USDG domain:", JSON.stringify(RHC.usdgEip3009Domain(4663)));
  } else if (cmd === "checklist") {
    RHC.mainnetCutover.forEach((s, i) => console.log(`${i + 1}. [ ] ${s}`));
  } else {
    console.log("usage: npm run rhc -- status|checklist");
  }
}

if (process.argv[1]?.endsWith("rhc.ts")) {
  main().catch((e) => {
    console.error("rhc error:", safeErrorMessage(e));
    process.exit(1);
  });
}
