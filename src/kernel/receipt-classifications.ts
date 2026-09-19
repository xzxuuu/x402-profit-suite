import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export const RECEIPT_CLASSES = ["owner_test", "internal_transfer", "external_customer"] as const;
export type ReceiptClass = typeof RECEIPT_CLASSES[number];
export interface EarningIdentity {
  id: string; ts: string; source: string; amount_micros: bigint; currency: string; unit: string; note: string;
}
export interface ReceiptClassification {
  earnId: string; fingerprint: string; category: ReceiptClass;
  settlementRef: string; independentPayerConfirmed: boolean; source: string; recordedAt: string;
}
const COLLECTION = "receipt-classifications-v1";
export const exactAmount = (micros: bigint) => `${micros / 1_000_000n}.${(micros % 1_000_000n).toString().padStart(6, "0")}`;
export function earningFingerprint(row: EarningIdentity): string {
  return createHash("sha256").update(JSON.stringify([row.ts, row.source, String(row.amount_micros), row.currency, row.unit, row.note])).digest("hex");
}
export function earningIdentities(db: Database.Database): EarningIdentity[] {
  return db.prepare("SELECT id,ts,source,amount_micros,currency,unit,note FROM earns ORDER BY ts,id").safeIntegers().all() as EarningIdentity[];
}
function readClassifications(db: Database.Database): ReceiptClassification[] {
  return (db.prepare("SELECT payload_json FROM import_records WHERE collection=?").all(COLLECTION) as {payload_json: string}[]).map(row => JSON.parse(row.payload_json));
}

export function receiptReviewCandidates(db: Database.Database) {
  const annotations = readClassifications(db);
  return earningIdentities(db).map(earning => {
    const matches = annotations.filter(row => row.earnId === earning.id);
    const annotation = matches.length === 1 ? matches[0] : undefined;
    let reason: "missing_classification" | "conflicting_classifications" | "changed_evidence" | "invalid_classification" | "reused_settlement" | null = null;
    if (!matches.length) reason = "missing_classification";
    else if (matches.length !== 1) reason = "conflicting_classifications";
    else if (annotation!.fingerprint !== earningFingerprint(earning)) reason = "changed_evidence";
    else if (!RECEIPT_CLASSES.includes(annotation!.category) || !/^eip155:8453:0x[a-f0-9]{64}:\d+$/.test(annotation!.settlementRef) || (annotation!.category === "external_customer" && annotation!.independentPayerConfirmed !== true)) reason = "invalid_classification";
    else if (annotations.filter(row => row.settlementRef === annotation!.settlementRef).length !== 1) reason = "reused_settlement";
    return {earning, category: reason ? "unclassified" as const : annotation!.category, reason};
  });
}

/** Display-only projection. Owner IDs and raw notes stay on the owner machine. */
export function receiptReviewQueue(db: Database.Database) {
  const pending = receiptReviewCandidates(db).filter(row => row.reason !== null)
    .sort((a, b) => b.earning.ts.localeCompare(a.earning.ts) || a.earning.id.localeCompare(b.earning.id));
  return {total: pending.length, limit: 20, items: pending.slice(0, 20).map(({earning, reason}) => ({
    fingerprint: earningFingerprint(earning), unitId: earning.unit,
    recordedAt: earning.ts, amount: exactAmount(earning.amount_micros), currency: earning.currency, reason,
    nextStep: earning.currency !== "USDC" ? "The local verifier supports Base USDC only. Keep this receipt unclassified pending a currency-specific review." : reason === "missing_classification"
      ? "Review locally: exact settlement, business attribution, and payer independence. No approval is inferred."
      : "Existing annotation conflicts with current evidence. Inspect locally; this command cannot overwrite history.",
  }))};
}

/** Explicit owner annotation only. No ledger, settlement, review outcome or balance mutation. */
export function recordReceiptClassification(db: Database.Database, input: Omit<ReceiptClassification, "recordedAt">): ReceiptClassification {
  if (!RECEIPT_CLASSES.includes(input.category) || !/^[a-f0-9]{64}$/.test(input.fingerprint) || !/^eip155:8453:0x[a-f0-9]{64}:\d+$/.test(input.settlementRef) || !/^[a-z0-9:_-]{1,160}$/.test(input.source)) throw new Error("invalid receipt classification");
  if (input.category === "external_customer" && input.independentPayerConfirmed !== true) throw new Error("external customer classification requires independent payer confirmation");
  return db.transaction(() => {
    const earning = earningIdentities(db).find(row => row.id === input.earnId);
    if (!earning || earningFingerprint(earning) !== input.fingerprint) throw new Error("earning fingerprint mismatch");
    const existing = readClassifications(db);
    const prior = existing.find(row => row.earnId === input.earnId);
    if (prior) {
      if (prior.fingerprint === input.fingerprint && prior.category === input.category && prior.settlementRef === input.settlementRef && prior.independentPayerConfirmed === input.independentPayerConfirmed && prior.source === input.source) return prior;
      throw new Error("receipt classification is append-only; conflicting annotation rejected");
    }
    if (existing.some(row => row.settlementRef === input.settlementRef)) throw new Error("settlement reference already assigned to another earning");
    const record = {...input, recordedAt: new Date().toISOString()};
    db.prepare("INSERT INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES (?,?,?,?,?,?)").run(COLLECTION, input.earnId, input.source, Date.now(), JSON.stringify(record), record.recordedAt);
    db.prepare("INSERT INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(`event-${randomUUID()}`, earning.unit === "holdco" ? "kernel" : earning.unit, "owner", "receipt_classified", `receipt-classified:${input.earnId}`, "completed", JSON.stringify({category: input.category, source: input.source}), JSON.stringify([input.settlementRef]), record.recordedAt);
    return record;
  }).immediate();
}

/** Exact accounting totals remain separate from owner-reviewed business interpretation. */
export function receiptClassificationSummary(db: Database.Database) {
  const groups = new Map<string, {category: ReceiptClass | "unclassified"; currency: string; count: number; micros: bigint}>();
  let eligible = 0n;
  const externalCustomerRecordsByUnit: Record<string, number> = {};
  for (const {earning, category} of receiptReviewCandidates(db)) {
    const key = JSON.stringify([category, earning.currency]);
    const group = groups.get(key) ?? {category, currency: earning.currency, count: 0, micros: 0n};
    group.count++; group.micros += earning.amount_micros; groups.set(key, group);
    if (category === "external_customer" && earning.currency === "USDC") eligible += earning.amount_micros;
    if (category === "external_customer") externalCustomerRecordsByUnit[earning.unit] = (externalCustomerRecordsByUnit[earning.unit] ?? 0) + 1;
  }
  return {
    groups: [...groups.values()].map(({micros, ...row}) => ({...row, amount: exactAmount(micros)})),
    eligibleExternalUsdc: exactAmount(eligible),
    externalCustomerRecordsByUnit,
    canFund: eligible >= 500_000_000n,
    thresholdUsdc: "500.000000",
    basis: "Only explicitly owner-reviewed external-customer USDC receipts count. Owner tests, internal transfers, unclassified receipts and other currencies are excluded. No live execution is enabled.",
  };
}
