import test from "node:test";
import assert from "node:assert/strict";
import { getDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { recordReviewOutcome, recordUnitReview } from "../src/kernel/portfolio-reviews.js";
import { governanceDebt } from "../src/kernel/governance-debt.js";

const base = {
  unitId: "payments", period: "2026-Q1", decision: "continue" as const,
  thesis: "Paid API demand can recur.", milestone: "Reconcile a repeat purchase.",
  rationale: "Test whether early demand repeats.", nextReviewAt: "2026-05-01T00:00:00.000Z",
};

test("governance debt preserves historical open milestones and separates follow-up from missing reviews", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const old = recordUnitReview(base, new Date("2026-01-01T00:00:00.000Z"));
  recordUnitReview({ ...base, period: "2026-Q2", nextReviewAt: "2026-12-01T00:00:00.000Z" }, new Date("2026-06-01T00:00:00.000Z"));
  const missed = recordUnitReview({ ...base, unitId: "data", nextReviewAt: "2026-07-01T00:00:00.000Z" }, new Date("2026-01-01T00:00:00.000Z"));
  recordReviewOutcome(missed.id, "missed", "No paid conversion.", [], new Date("2026-07-02T00:00:00.000Z"));
  const before = db.prepare("SELECT total_changes() AS count").get();

  const debt = governanceDebt(db, new Date("2026-09-19T12:00:00.000Z"));
  assert.deepEqual(debt.counts, { overdueOutcomes: 1, dueReviews: 0, followUps: 1, unreviewedUnits: 7 });
  assert.equal(debt.total, 9);
  assert.deepEqual(debt.items.slice(0, 2).map(({ unitId, kind }) => ({ unitId, kind })), [
    { unitId: "payments", kind: "overdue_outcome" },
    { unitId: "data", kind: "follow_up" },
  ]);
  assert.equal(debt.items[0].period, old.period);
  assert.equal(debt.items[0].daysOverdue, 141);
  assert.ok(!JSON.stringify(debt).includes(old.thesis));
  assert.ok(!JSON.stringify(debt).includes(missed.rationale));
  assert.ok(!JSON.stringify(debt).includes(old.id));
  assert.deepEqual(db.prepare("SELECT total_changes() AS count").get(), before);
});

test("closing an overdue outcome clears debt, and bounded results retain full counts", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const review = recordUnitReview(base, new Date("2026-01-01T00:00:00.000Z"));
  const at = new Date("2026-09-19T12:00:00.000Z");
  assert.equal(governanceDebt(db, at, 1).counts.overdueOutcomes, 1);
  assert.equal(governanceDebt(db, at, 1).items.length, 1);
  assert.equal(governanceDebt(db, at, 1).total, 9);
  recordReviewOutcome(review.id, "achieved", "Reconciled purchase confirmed.", ["artifact:purchase-proof"], at);
  assert.equal(governanceDebt(db, at).counts.overdueOutcomes, 0);
  assert.equal(governanceDebt(db, at).counts.dueReviews, 1);
  assert.equal(governanceDebt(db, at).total, 9);
  assert.equal(governanceDebt(db, at).items[0].kind, "review_due");
  assert.throws(() => governanceDebt(db, at, 0), /limit/);
});

test.after(() => closeDatabaseForTests());
