// Guarded official-stack Solana buyer. Run locally; the seller ATA is checked
// read-only before the official SVM scheme is allowed to sign.
import { runBuyer } from "./lib/buyer.js";
import { safeErrorMessage } from "./lib/log-safe.js";

export async function main(argv = process.argv.slice(2)): Promise<void> {
  await runBuyer("solana", argv);
}

if (process.argv[1]?.endsWith("/pay-solana.ts")) {
  main().catch((error) => {
    console.error(`paysol error: ${safeErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
