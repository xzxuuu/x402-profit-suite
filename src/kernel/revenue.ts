import type Database from "better-sqlite3";
import { receiptClassificationSummary, receiptReviewQueue } from "./receipt-classifications.js";
import { reviewedReceiptSummary } from "./reviewed-receipts.js";

const decimal = (micros: bigint): string => `${micros / 1_000_000n}.${(micros % 1_000_000n).toString().padStart(6, "0")}`;

/** All-time recorded earnings and current workflow state; no receipt verification or writes. */
export function revenueOverview(db: Database.Database) {
  return db.transaction(() => {
    const earnings = new Map<string, { source: string; currency: string; count: number; micros: bigint }>();
    for (const row of db.prepare("SELECT source, currency, amount_micros FROM earns ORDER BY source, currency").safeIntegers().iterate() as Iterable<{ source: string; currency: string; amount_micros: bigint }>) {
      const key = JSON.stringify([row.source, row.currency]);
      const group = earnings.get(key) ?? { source: row.source, currency: row.currency, count: 0, micros: 0n };
      group.count++; group.micros += row.amount_micros; earnings.set(key, group);
    }
    const pipeline = new Map<string, { status: string; currency: string; count: number; micros: bigint }>();
    const attention = { needsReview: 0, needsRevision: 0, readyForDelivery: 0, awaitingPayment: 0, needsReconciliation: 0 };
    for (const row of db.prepare("SELECT status, currency, amount_micros, review_status, reconciliation_status FROM freelance_jobs ORDER BY status, currency").safeIntegers().iterate() as Iterable<{ status: string; currency: string; amount_micros: bigint; review_status: string; reconciliation_status: string }>) {
      const key = JSON.stringify([row.status, row.currency]);
      const group = pipeline.get(key) ?? { status: row.status, currency: row.currency, count: 0, micros: 0n };
      group.count++; group.micros += row.amount_micros; pipeline.set(key, group);
      if (row.status === "review" && row.review_status === "pending") attention.needsReview++;
      if (["review", "in_progress"].includes(row.status) && row.review_status === "changes_requested") attention.needsRevision++;
      if (row.status === "review" && row.review_status === "approved") attention.readyForDelivery++;
      if (row.status === "delivered") attention.awaitingPayment++;
      if (row.status === "paid" && row.reconciliation_status === "unreconciled") attention.needsReconciliation++;
    }
    const traffic = db.prepare("SELECT COUNT(*) AS requests, COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS successful FROM meter_events").get() as { requests: number; successful: number };
    return {
      earnings: [...earnings.values()].map(({ micros, ...row }) => ({ ...row, amount: decimal(micros) })),
      freelance: [...pipeline.values()].map(({ micros, ...row }) => ({ ...row, amount: decimal(micros) })),
      attention, traffic,
      receiptClasses: receiptClassificationSummary(db),
      receiptReviewQueue: receiptReviewQueue(db),
      reviewedEvidence: reviewedReceiptSummary(db),
    };
  }).deferred();
}
