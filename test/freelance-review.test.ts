import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { createFreelanceJob, getFreelanceJob, reconcileFreelancePayment, setFreelanceReviewStatus, transitionFreelanceJob } from "../src/kernel/jobs.js";
import { setUnitStatus } from "../src/kernel/unit-state.js";

test("freelance revisions require fresh review and repeated review rounds retain audit history", () => {
  resetDatabaseForTests();
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  const job = createFreelanceJob({ platform: "synthetic", title: "README fixture", scope: "Synthetic documentation review", acceptanceCriteria: ["Review revised README"], amountMicros: 100_000_000, currency: "USD", artifactRefs: ["fixture:readme-v1"] });
  for (const status of ["qualified", "proposal", "accepted", "in_progress", "review"] as const) transitionFreelanceJob(job.id, status);
  for (let round = 0; round < 3; round += 1) {
    setFreelanceReviewStatus(job.id, "changes_requested");
    assert.equal(transitionFreelanceJob(job.id, "in_progress").reviewStatus, "pending");
    transitionFreelanceJob(job.id, "review");
    setFreelanceReviewStatus(job.id, "approved");
    const before = getFreelanceJob(job.id);
    assert.throws(() => transitionFreelanceJob(job.id, "delivered", { artifactRefs: [`fixture:unreviewed-${round}`] }), /approved human review/);
    assert.deepEqual(getFreelanceJob(job.id), before);
    const changed = transitionFreelanceJob(job.id, "review", { artifactRefs: [`fixture:readme-v${round + 2}`] });
    assert.equal(changed.reviewStatus, "pending");
    assert.throws(() => transitionFreelanceJob(job.id, "delivered"), /approved human review/);
  }
  setFreelanceReviewStatus(job.id, "approved");
  assert.equal(transitionFreelanceJob(job.id, "in_progress").reviewStatus, "pending");
  transitionFreelanceJob(job.id, "review");
  assert.throws(() => transitionFreelanceJob(job.id, "delivered"), /approved human review/);
  setFreelanceReviewStatus(job.id, "approved");
  const delivered = transitionFreelanceJob(job.id, "delivered");
  const eventsBefore = getDatabase().prepare("SELECT * FROM events ORDER BY id").all();
  assert.deepEqual(transitionFreelanceJob(job.id, "delivered"), delivered);
  assert.throws(() => transitionFreelanceJob(job.id, "delivered", { artifactRefs: ["fixture:replacement"] }), /cannot be changed/);
  assert.deepEqual(getDatabase().prepare("SELECT * FROM events ORDER BY id").all(), eventsBefore);
  const reviews = getDatabase().prepare("SELECT evidence_json FROM events WHERE action='freelance_review_updated'").all() as { evidence_json: string }[];
  assert.equal(reviews.length, 8);
  assert.ok(reviews.some(row => row.evidence_json.includes("fixture:readme-v4")));
  transitionFreelanceJob(job.id, "paid", { paymentRef: "synthetic-public-receipt" });
  assert.throws(() => transitionFreelanceJob(job.id, "paid", { artifactRefs: ["fixture:replacement"] }), /cannot be changed/);
  reconcileFreelancePayment(job.id, "synthetic-public-receipt");
  transitionFreelanceJob(job.id, "closed");
  assert.throws(() => transitionFreelanceJob(job.id, "closed", { artifactRefs: ["fixture:replacement"] }), /cannot be changed/);
});

test.after(() => closeDatabaseForTests());
