import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { isKnownOwnerTestPayerHash } from "./reviewed-receipts.js";
import { verifyBaseSettlement } from "./base-settlement.js";
import { earningIdentities, earningFingerprint, RECEIPT_CLASSES, recordReceiptClassification, type ReceiptClass } from "./receipt-classifications.js";

export interface ReceiptReviewInput {
  earnId: string; fingerprint: string; category: ReceiptClass; txHash: string;
  attributionConfirmed: boolean; independentPayerConfirmed: boolean;
}

/** Explicit local operator action; RPC reads cannot add accounting or grant execution authority. */
export async function classifyRecordedReceipt(db: Database.Database, input: ReceiptReviewInput, recipient: string, fetcher: typeof fetch = globalThis.fetch) {
  if (!/^[a-zA-Z0-9:_-]{1,160}$/.test(input.earnId) || !/^[a-f0-9]{64}$/.test(input.fingerprint) || !RECEIPT_CLASSES.includes(input.category) || !/^0x[0-9a-fA-F]{64}$/.test(input.txHash)) throw new Error("invalid receipt review identity");
  if (input.attributionConfirmed !== true) throw new Error("explicit business attribution confirmation is required");
  if (input.category === "external_customer" && input.independentPayerConfirmed !== true) throw new Error("independent payer confirmation is required");
  if (input.category !== "external_customer" && input.independentPayerConfirmed) throw new Error("payer independence is incompatible with this classification");
  function checkEarning() {
    const earning = earningIdentities(db).find(row => row.id === input.earnId);
    if (!earning || earningFingerprint(earning) !== input.fingerprint) throw new Error("earning changed or not found; refresh the local review queue");
    if (earning.currency !== "USDC") throw new Error("this verifier supports Base USDC receipts only");
    if (input.category === "external_customer") {
      const state = db.prepare("SELECT status FROM units WHERE id=?").get(earning.unit === "holdco" ? "kernel" : earning.unit) as {status: string} | undefined;
      if (state?.status !== "active") throw new Error("external customer attribution requires an active unit");
    }
    return earning;
  }
  const earning = checkEarning();
  const settlement = await verifyBaseSettlement(input.txHash, recipient, fetcher);
  if (settlement.amountAtomic !== String(earning.amount_micros)) throw new Error("settlement amount does not match the recorded earning");
  if (input.category === "external_customer" && settlement.sender === recipient.toLowerCase()) throw new Error("self-transfer cannot be external customer revenue");
  if (input.category === "external_customer" && isKnownOwnerTestPayerHash(createHash("sha256").update(settlement.sender).digest("hex"))) throw new Error("known owner testing wallet cannot be external customer revenue");
  return db.transaction(() => {
    checkEarning();
    return recordReceiptClassification(db, {
      earnId: input.earnId, fingerprint: input.fingerprint, category: input.category,
      settlementRef: `${settlement.network}:${settlement.txHash}:${settlement.logIndex}`,
      independentPayerConfirmed: input.independentPayerConfirmed, source: "owner:local-receipt-review-v1",
    });
  }).immediate();
}
