import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { insertEarn, recordSpendInDatabase } from "../src/kernel/accounting.js";
import { recordReviewOutcome, recordUnitReview } from "../src/kernel/portfolio-reviews.js";
import { portfolioOverview } from "../src/kernel/portfolio.js";
import { earningIdentities, earningFingerprint, recordReceiptClassification } from "../src/kernel/receipt-classifications.js";

const asOf = new Date("2026-10-01T00:00:00.000Z");
const input = {
  unitId: "payments", period: "2026-Q3", decision: "continue" as const,
  thesis: "Paid APIs can be repeatable.", milestone: "Record another reconciled earning.",
  rationale: "One record is not enough to scale.", nextReviewAt: "2026-12-15T00:00:00.000Z",
};

test("decision briefs compare review snapshots, keep budget advisory, and do not write", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  insertEarn(db, "seller", 1_000_000, "fixture", "payments", "brief:1", "USDC");
  recordUnitReview(input, new Date("2026-09-14T00:00:00.000Z"));
  insertEarn(db, "seller", 2_000_000, "fixture", "payments", "brief:2", "USDC");
  recordSpendInDatabase(db, "ops", 2, "fixture", "payments");
  const before = db.prepare("SELECT total_changes() AS n").get();

  const value = portfolioOverview(db, asOf);
  const payments = value.decisionBriefs.find((row) => row.unitId === "payments")!;
  assert.equal(payments.prompt, "investigate");
  assert.match(payments.missingEvidence.join(" "), /external customer receipt/);
  assert.equal(payments.sinceReview?.delta.earnRecords, 1);
  assert.equal(payments.sinceReview?.reviewedAt, "2026-09-14T00:00:00.000Z");
  assert.deepEqual(payments.budget, { envelopeUsdc: "35.000000", spentUsdc: "2.000000", utilizationPct: 5.71, overEnvelope: false });
  assert.equal(payments.currentMilestone?.description, input.milestone);
  assert.match(payments.missingEvidence.join(" "), /milestone has no recorded outcome/);
  assert.equal(value.decisionBriefs.find((row) => row.unitId === "data")?.sinceReview, null);
  assert.ok(!value.decisionBriefs.find((row) => row.unitId === "data")?.missingEvidence.some((item) => item.includes("Repeatability")));
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), before);
});

test("decision prompts respect missed milestones and planning exceptions without changing state", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const review = recordUnitReview(input, new Date("2026-09-14T00:00:00.000Z"));
  recordReviewOutcome(review.id, "missed", "No paid repeatability.", [], new Date("2026-09-20T00:00:00.000Z"));
  recordSpendInDatabase(db, "ops", 36, "fixture", "payments");
  const before = db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get();
  const brief = portfolioOverview(db, asOf).decisionBriefs.find((row) => row.unitId === "payments")!;
  assert.equal(brief.prompt, "consider_pausing");
  assert.equal(brief.budget?.overEnvelope, true);
  assert.match(brief.proofAgainst.join(" "), /planning envelope/);
  assert.match(brief.proofAgainst.join(" "), /milestone was missed/);
  assert.deepEqual(db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get(), before);
});

test("harvest prompt requires a prior owner choice and reviewed external receipts", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  recordUnitReview({ ...input, decision: "harvest" }, new Date("2026-09-14T00:00:00.000Z"));
  assert.equal(portfolioOverview(db, asOf).decisionBriefs.find((row) => row.unitId === "payments")?.prompt, "investigate");
  insertEarn(db, "seller", 1_000_000, "fixture", "payments", "brief:harvest", "USDC");
  assert.equal(portfolioOverview(db, asOf).decisionBriefs.find((row) => row.unitId === "payments")?.prompt, "investigate");
  const earning = earningIdentities(db)[0];
  recordReceiptClassification(db, {earnId: earning.id, fingerprint: earningFingerprint(earning), category: "external_customer", independentPayerConfirmed: true, settlementRef: `eip155:8453:0x${"a".repeat(64)}:1`, source: "owner:test"});
  assert.equal(portfolioOverview(db, asOf).decisionBriefs.find((row) => row.unitId === "payments")?.prompt, "harvest");
});

test.after(() => closeDatabaseForTests());
