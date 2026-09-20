import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { createFreelanceJob, getFreelanceJob, reconcileFreelancePayment, setFreelanceReviewStatus, transitionFreelanceJob } from "../src/kernel/jobs.js";
import { setUnitStatus } from "../src/kernel/unit-state.js";

function paidJob(id: string, paymentRef: string) {
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  createFreelanceJob({ id, platform: "synthetic", title: "fixture", scope: "fixture", acceptanceCriteria: ["fixture"], amountMicros: 100_000_000, currency: "USD" });
  for (const status of ["qualified", "proposal", "accepted", "in_progress", "review"] as const) transitionFreelanceJob(id, status);
  setFreelanceReviewStatus(id, "approved");
  transitionFreelanceJob(id, "delivered");
  return transitionFreelanceJob(id, "paid", { paymentRef });
}

function snapshot() {
  const db = getDatabase();
  return ["freelance_jobs", "earns", "journal_transactions", "journal_lines", "events"].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
}

test("paid jobs must reconcile before closing; reconciled references and retries remain stable", () => {
  resetDatabaseForTests();
  paidJob("job-close", "receipt-close");
  let before = snapshot();
  assert.throws(() => transitionFreelanceJob("job-close", "closed"), /reconciliation/);
  assert.deepEqual(snapshot(), before);
  reconcileFreelancePayment("job-close", "receipt-close");
  before = snapshot();
  assert.throws(() => transitionFreelanceJob("job-close", "paid", { paymentRef: "replacement" }), /reconciled payment reference/);
  assert.deepEqual(snapshot(), before);
  reconcileFreelancePayment("job-close", "receipt-close");
  assert.deepEqual(snapshot(), before);
  transitionFreelanceJob("job-close", "closed");
  before = snapshot();
  assert.throws(() => transitionFreelanceJob("job-close", "closed", { paymentRef: "replacement" }), /reconciled payment reference/);
  assert.deepEqual(snapshot(), before);
  assert.equal(getFreelanceJob("job-close")?.reconciliationStatus, "reconciled");
});

test("overlapping job IDs cannot reconcile the same receipt twice", () => {
  resetDatabaseForTests();
  paidJob("job-ab", "shared-receipt");
  reconcileFreelancePayment("job-ab", "shared-receipt");
  paidJob("job-a", "shared-receipt");
  const before = snapshot();
  assert.throws(() => reconcileFreelancePayment("job-a", "shared-receipt"), /another ledger entry/);
  assert.deepEqual(snapshot(), before);
});

test("unpaid abandoned leads can still close without earnings", () => {
  resetDatabaseForTests();
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  createFreelanceJob({ id: "abandoned", platform: "synthetic", title: "fixture", scope: "fixture", acceptanceCriteria: ["fixture"], amountMicros: 1, currency: "USDC" });
  assert.equal(transitionFreelanceJob("abandoned", "closed").status, "closed");
  assert.deepEqual(getDatabase().prepare("SELECT COUNT(*) AS n FROM earns").get(), { n: 0 });
});

test.after(() => closeDatabaseForTests());
