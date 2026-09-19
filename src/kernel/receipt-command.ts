import { RECEIPT_CLASSES, type ReceiptClass } from "./receipt-classifications.js";
import type { ReceiptReviewInput } from "./receipt-review.js";

export const RECEIPT_USAGE = "receipts list | apply-reviewed --write-mode --confirm | classify <earn-id> <owner_test|internal_transfer|external_customer> --fingerprint <sha256> --tx <hash> --confirm-attribution [--independent-payer] --write-mode --confirm";
export function parseReceiptCommand(args: string[]): {command: "list" | "apply-reviewed"} | {command: "classify"; input: ReceiptReviewInput} {
  if (args.length === 1 && args[0] === "list") return {command: "list"};
  if (args.join(" ") === "apply-reviewed --write-mode --confirm") return {command: "apply-reviewed"};
  if (args[0] !== "classify" || !/^[A-Za-z0-9:_-]{1,160}$/.test(args[1] ?? "") || !RECEIPT_CLASSES.includes(args[2] as ReceiptClass)) throw new Error(RECEIPT_USAGE);
  const flags = new Map<string, string | true>();
  const booleans = ["--write-mode", "--confirm", "--confirm-attribution", "--independent-payer"];
  for (let i = 3; i < args.length; i++) {
    const flag = args[i];
    if (flags.has(flag) || ![...booleans, "--fingerprint", "--tx"].includes(flag)) throw new Error("unknown or duplicate receipt flag");
    if (booleans.includes(flag)) flags.set(flag, true);
    else {
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error("missing receipt flag value");
      flags.set(flag, args[++i]);
    }
  }
  if (!["--write-mode", "--confirm", "--confirm-attribution"].every(flag => flags.get(flag) === true)) throw new Error("classification requires --write-mode --confirm --confirm-attribution");
  const fingerprint = String(flags.get("--fingerprint") ?? ""), txHash = String(flags.get("--tx") ?? "");
  if (!/^[a-f0-9]{64}$/.test(fingerprint) || !/^0x[a-f0-9]{64}$/i.test(txHash)) throw new Error("invalid receipt fingerprint or transaction hash");
  const independentPayerConfirmed = flags.get("--independent-payer") === true;
  if ((args[2] === "external_customer") !== independentPayerConfirmed) throw new Error("--independent-payer is required only for external_customer");
  return {command: "classify", input: {earnId: args[1], category: args[2] as ReceiptClass, fingerprint, txHash, attributionConfirmed: true, independentPayerConfirmed}};
}
