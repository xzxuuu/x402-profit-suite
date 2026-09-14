import test from "node:test";
import assert from "node:assert/strict";
import { freelanceNext } from "../src/kernel/freelance-next.js";
import type { FreelanceJob } from "../src/kernel/types.js";

const base: FreelanceJob = { id: "fixture", platform: "synthetic", title: "private fixture title", scope: "private fixture scope", acceptanceCriteria: ["fixture"], artifactRefs: ["private-fixture-ref"], status: "lead", reviewStatus: "pending", reconciliationStatus: "unreconciled", amountMicros: 100_000_000, currency: "USD", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
const now = new Date("2026-09-14T00:00:00.000Z");

test("operator queue distinguishes review rounds, payment and closure without exposing deliverables", () => {
  const jobs: FreelanceJob[] = [
    { ...base, id: "review", status: "review" },
    { ...base, id: "revision", status: "review", reviewStatus: "changes_requested" },
    { ...base, id: "delivery", status: "review", reviewStatus: "approved" },
    { ...base, id: "payment", status: "delivered" },
    { ...base, id: "reconcile", status: "paid" },
    { ...base, id: "close", status: "paid", reconciliationStatus: "reconciled" },
    { ...base, id: "closed", status: "closed" },
  ];
  const snapshot = structuredClone(jobs);
  const queue = freelanceNext(jobs, now);
  assert.equal(queue.length, 6);
  for (const [id, text] of [["review", "obtain human review"], ["revision", "revise deliverables"], ["delivery", "approval to send"], ["payment", "confirm payment"], ["reconcile", "reconcile confirmed"], ["close", "close reconciled"]]) assert.ok(queue.find(job => job.id === id)?.action.includes(text));
  assert.ok(!JSON.stringify(queue).includes("private"));
  assert.deepEqual(jobs, snapshot);
});

test("only outstanding delivery work becomes overdue, with deterministic deadline ordering", () => {
  const jobs: FreelanceJob[] = [
    { ...base, id: "lead", dueAt: "2020-01-01" },
    { ...base, id: "paid", status: "paid", dueAt: "2020-01-01" },
    { ...base, id: "later", status: "accepted", dueAt: "2026-09-13T23:00:00Z" },
    { ...base, id: "first", status: "in_progress", dueAt: "2026-09-12T00:00:00Z" },
    { ...base, id: "equal", status: "review", dueAt: now.toISOString() },
    { ...base, id: "invalid", status: "review", dueAt: "invalid legacy date" },
  ];
  const queue = freelanceNext(jobs, now);
  assert.deepEqual(queue.filter(job => job.overdue).map(job => job.id), ["first", "later"]);
  assert.equal(queue[queue.length - 1].dueAt, null);
  assert.equal(queue.find(job => job.id === "first")?.currency, "USD");
  assert.deepEqual(freelanceNext([], now), []);
  assert.throws(() => freelanceNext(jobs, new Date("invalid")), /invalid queue time/);
});
