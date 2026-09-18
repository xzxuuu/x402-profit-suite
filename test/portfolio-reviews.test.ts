import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { insertEarn } from "../src/kernel/accounting.js";
import { listUnitReviews, recordReviewOutcome, recordUnitReview } from "../src/kernel/portfolio-reviews.js";
import { portfolioOverview } from "../src/kernel/portfolio.js";

const reviewInput = {
  unitId: "payments",
  period: "2026-Q3",
  decision: "increase_attention" as const,
  thesis: "Small paid APIs can become a repeatable distribution wedge.",
  milestone: "Record three independently reconciled customer payments.",
  rationale: "One revenue record exists, but repeatability is not proven.",
  nextReviewAt: "2026-12-15T00:00:00.000Z",
};

test("unit reviews snapshot evidence, audit once, and never imply a lifecycle or budget mutation", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  insertEarn(db, "seller", 30_000, "fixture", "payments", "review:payment", "USDC");
  const beforeUnit = db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get();

  const review = recordUnitReview(reviewInput, new Date("2026-09-14T12:00:00.000Z"));
  assert.deepEqual(review.evidence, { earnRecords: 1, completedProposals: 0, activeArtifacts: 0, openWork: 0, successfulRequests: 0 });
  assert.deepEqual(db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get(), beforeUnit);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM events WHERE action='unit_portfolio_reviewed'").pluck().get(), 1);

  const retry = recordUnitReview(reviewInput, new Date("2026-09-14T12:00:00.000Z"));
  assert.equal(retry.id, review.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM events WHERE action='unit_portfolio_reviewed'").pluck().get(), 1);
  assert.equal(listUnitReviews("payments").length, 1);
  assert.throws(() => recordUnitReview({ ...reviewInput, rationale: "different" }, new Date("2026-09-14T12:00:00.000Z")), /different review already exists/);
});

test("portfolio scorecards distinguish due, scheduled, and unreviewed reviews", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  recordUnitReview(reviewInput, new Date("2026-09-14T12:00:00.000Z"));

  const scheduled = portfolioOverview(db, new Date("2026-10-01T00:00:00.000Z"));
  assert.equal(scheduled.scorecards.find(row => row.unitId === "payments")?.review?.decision, "increase_attention");
  assert.equal(scheduled.scorecards.find(row => row.unitId === "payments")?.review?.state, "scheduled");
  assert.equal(scheduled.scorecards.find(row => row.unitId === "data")?.review, null);

  const due = portfolioOverview(db, new Date("2026-12-16T00:00:00.000Z"));
  assert.equal(due.scorecards.find(row => row.unitId === "payments")?.review?.state, "due");
});

test("milestone outcomes are immutable, evidence-bound, audited, and advisory", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const review = recordUnitReview(reviewInput, new Date("2026-09-14T12:00:00.000Z"));
  const beforeUnit = db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get();

  const outcome = recordReviewOutcome(review.id, "achieved", "Three receipts were reconciled.", ["artifact:receipt-rollup-v1"], new Date("2026-11-30T12:00:00.000Z"));
  assert.equal(outcome.outcome, "achieved");
  assert.deepEqual(outcome.evidenceRefs, ["artifact:receipt-rollup-v1"]);
  assert.deepEqual(db.prepare("SELECT status, budget_micros FROM units WHERE id='payments'").get(), beforeUnit);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE action='unit_review_outcome_recorded'").pluck().get(), 1);

  const retry = recordReviewOutcome(review.id, "achieved", "Three receipts were reconciled.", ["artifact:receipt-rollup-v1"], new Date("2026-11-30T12:00:00.000Z"));
  assert.equal(retry.id, outcome.id);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE action='unit_review_outcome_recorded'").pluck().get(), 1);
  assert.equal(listUnitReviews("payments")[0].outcome?.outcome, "achieved");
  assert.throws(() => recordReviewOutcome(review.id, "missed", "Changed result.", [], new Date("2026-11-30T12:00:00.000Z")), /different outcome/);

  const portfolio = portfolioOverview(db, new Date("2026-12-20T00:00:00.000Z"));
  const card = portfolio.scorecards.find(row => row.unitId === "payments");
  assert.equal(card?.review?.state, "achieved");
  assert.deepEqual(card?.review?.outcome, { status: "achieved", note: "Three receipts were reconciled.", evidenceCount: 1, recordedAt: "2026-11-30T12:00:00.000Z" });
});

test("missed milestones produce a hold prompt without changing unit state", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const review = recordUnitReview({ ...reviewInput, unitId: "data" }, new Date("2026-09-14T12:00:00.000Z"));
  recordReviewOutcome(review.id, "missed", "No paid report was recorded.", [], new Date("2026-12-14T12:00:00.000Z"));
  const card = portfolioOverview(db, new Date("2026-12-20T00:00:00.000Z")).scorecards.find(row => row.unitId === "data");
  assert.equal(card?.signal, "hold");
  assert.match(card?.rationale ?? "", /milestone was missed/);
  assert.equal(db.prepare("SELECT status FROM units WHERE id='data'").pluck().get(), "active");
});

test("review input rejects stale dates, unknown decisions, and malformed periods", () => {
  resetDatabaseForTests();
  const now = new Date("2026-09-14T12:00:00.000Z");
  assert.throws(() => recordUnitReview({ ...reviewInput, period: "2026-13" }, now), /period/);
  assert.throws(() => recordUnitReview({ ...reviewInput, decision: "invest" as any }, now), /decision/);
  assert.throws(() => recordUnitReview({ ...reviewInput, nextReviewAt: "2026-01-01" }, now), /future/);
  const review = recordUnitReview(reviewInput, now);
  assert.throws(() => recordReviewOutcome(review.id, "achieved", "Claimed without evidence.", [], now), /evidence reference/);
  assert.throws(() => recordReviewOutcome(review.id, "missed", "Duplicate refs.", ["same", "same"], now), /unique/);
});

test.after(() => closeDatabaseForTests());
