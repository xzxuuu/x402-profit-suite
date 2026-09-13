// Guarded official-stack EVM buyer. Run locally; signing is impossible unless
// both --spend and (for mainnet) --confirm-mainnet are present.
import { runBuyer } from "./lib/buyer.js";
import { safeErrorMessage } from "./lib/log-safe.js";

export async function main(argv = process.argv.slice(2)): Promise<void> {
  await runBuyer("evm", argv);
}

if (process.argv[1]?.endsWith("/pay-official.ts")) {
  main().catch((error) => {
    console.error(`paytest error: ${safeErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
