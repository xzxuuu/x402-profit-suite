import test from "node:test";
import assert from "node:assert/strict";
import { getDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { revenueOverview } from "../src/kernel/revenue.js";
import { createFreelanceJob } from "../src/kernel/jobs.js";
import { setUnitStatus } from "../src/kernel/unit-state.js";

test("revenue overview separates currencies, retains exact micros, and never counts capital or traffic as earnings", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  assert.deepEqual(revenueOverview(db).earnings, []);
  const insert = db.prepare("INSERT INTO earns (id,ts,source,amount_micros,note,unit,currency) VALUES (?, '2026-01-01', ?, ?, 'private fixture note', 'payments', ?)");
  insert.run("a", "seller", 1n, "USDC");
  insert.run("b", "freelance", 100_000_000n, "USD");
  insert.run("c", "freelance", 100_000_000n, "USDC");
  insert.run("d", "seller", 9_007_199_254_740_991n, "USDC");
  insert.run("e", "seller", 9_007_199_254_740_991n, "USDC");
  db.prepare("INSERT INTO meter_events VALUES (?, '2026-01-01', '/synthetic', 'synthetic', ?, ?, 1, 'private fixture ref')").run("probe", 0, 1);
  db.prepare("INSERT INTO meter_events VALUES (?, '2026-01-01', '/synthetic', 'synthetic', ?, ?, 1, 'private fixture ref')").run("failed", 100000, 0);
  const before = db.prepare("SELECT total_changes() AS n").get();
  const result = revenueOverview(db);
  assert.deepEqual(result.earnings, [
    { source: "freelance", currency: "USD", count: 1, amount: "100.000000" },
    { source: "freelance", currency: "USDC", count: 1, amount: "100.000000" },
    { source: "seller", currency: "USDC", count: 3, amount: "18014398509.481983" },
  ]);
  assert.deepEqual(result.traffic, { requests: 2, successful: 1 });
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), before);
  assert.ok(!JSON.stringify(result).includes("private fixture"));
});

test("freelance workflow amounts stay separate from earnings and attention follows review/payment state", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const fixtures = [
    ["review", "pending", "unreconciled"], ["review", "approved", "unreconciled"],
    ["review", "changes_requested", "unreconciled"], ["delivered", "approved", "unreconciled"],
    ["paid", "approved", "unreconciled"], ["paid", "approved", "reconciled"],
    ["closed", "pending", "unreconciled"],
  ];
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  for (const [status, review, reconciliation] of fixtures) {
    const job = createFreelanceJob({ platform: "synthetic", title: "fixture", scope: "fixture", acceptanceCriteria: ["fixture"], amountMicros: 100_000_001, currency: "USD" });
    db.prepare("UPDATE freelance_jobs SET status=?,review_status=?,reconciliation_status=? WHERE id=?").run(status, review, reconciliation, job.id);
  }
  const result = revenueOverview(db);
  assert.deepEqual(result.earnings, []);
  assert.deepEqual(result.attention, { needsReview: 1, needsRevision: 1, readyForDelivery: 1, awaitingPayment: 1, needsReconciliation: 1 });
  assert.deepEqual(result.freelance.find(row => row.status === "review"), { status: "review", currency: "USD", count: 3, amount: "300.000003" });
});

test.after(() => closeDatabaseForTests());
