import { PAY_TO } from "./config.js";
import { recordSellerSettlement } from "./ledger.js";
import { verifyBaseSettlement } from "./kernel/base-settlement.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const args = process.argv.slice(2);
const network = args[0] === "base" ? args.shift() : "base";
const txHash = args.shift();
if (network !== "base") {
  console.error("reconcile failed: only the Base network is enabled");
  process.exit(1);
}
if (!txHash) {
  console.error("usage: npm run reconcile -- base <base-transaction-hash> [note]");
  process.exit(1);
}
if (!PAY_TO) {
  console.error("reconcile failed: X402_PAY_TO is not configured");
  process.exit(1);
}

try {
  const verified = await verifyBaseSettlement(txHash, PAY_TO);
  const result = recordSellerSettlement({
    network: verified.network,
    txHash: verified.txHash,
    token: verified.token,
    amountAtomic: verified.amountAtomic,
    recipient: verified.recipient,
    verificationStatus: "verified",
    note: args.join(" ") || "verified Base x402 settlement",
    unit: "payments",
  });
  console.log(`reconciled=${result.inserted} network=${verified.network} amountAtomic=${verified.amountAtomic} tx=${verified.txHash}`);
} catch (error) {
  console.error("reconcile failed:", safeErrorMessage(error));
  process.exit(1);
}
