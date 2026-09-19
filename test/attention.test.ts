import test from "node:test";
import assert from "node:assert/strict";
import { attentionQueue } from "../src/control/attention.js";
import type { GovernanceDebtItem } from "../src/kernel/governance-debt.js";

const now = new Date("2026-09-19T12:00:00Z");
const units = [{ id: "freelance", status: "paused" }, { id: "data", status: "active" }];
const review = (i: number): GovernanceDebtItem => ({ unitId: "data", unitName: "Data", unitStatus: "active", kind: "overdue_outcome", period: `period-${i}`, dueAt: "2026-09-01T00:00:00Z", daysOverdue: 18 });

test("attention counts the complete snapshot while showing eight deterministic items", () => {
  const work = Array.from({ length: 25 }, (_, i) => ({ id: `job-${i}`, action: "Complete delivery", overdue: true, dueAt: "2026-08-01T00:00:00Z" }));
  const debt = Array.from({ length: 30 }, (_, i) => review(i));
  const result = attentionQueue(work, debt, [], units, now);
  assert.equal(result.total, 55); assert.equal(result.counts.overdue, 55); assert.equal(result.items.length, 8);
  assert.deepEqual(result, attentionQueue([...work].reverse(), [...debt].reverse(), [], units, now));
  assert.equal(result.items[0].unitStatus, "paused");
  assert.equal(result.items[0].source, "work");
  assert.match(result.items[0].href, /^#work\/job\//);
});

test("attention ranks reviews before decisions and next steps, deduplicates, and preserves missing dates", () => {
  const work = [{ id: "a/b", action: "Qualify scope", overdue: false, dueAt: null }];
  const debt = [{ ...review(1), kind: "unreviewed" as const, dueAt: null }];
  const proposals = [{ id: "proposal-1", unitId: "data", actionType: "create_artifact", status: "pending_approval", expiresAt: "2026-09-18T00:00:00Z" }];
  const result = attentionQueue([...work, ...work], debt, proposals, units, now);
  assert.deepEqual(result.items.map(item => item.category), ["reviews", "decisions", "next"]);
  assert.equal(result.items[2].dueAt, null);
  assert.equal(result.items[2].href, "#work/job/a%2Fb");
  assert.equal(result.items[1].title, "Review expired proposal");
  assert.equal(result.total, 3);
  assert.equal(attentionQueue([], [], [{ ...proposals[0], status: "completed" }], units, now).total, 0);
});

test("attention normalizes date offsets to UTC and sorts equal priority by time then source key", () => {
  const result = attentionQueue([
    { id: "b", action: "Complete", overdue: true, dueAt: "2026-09-19T10:00:00+02:00" },
    { id: "a", action: "Complete", overdue: true, dueAt: "2026-09-19T08:00:00Z" },
  ], [], [], units, now);
  assert.deepEqual(result.items.map(item => item.key), ["work:a", "work:b"]);
  assert.equal(result.items[0].dueAt, "2026-09-19T08:00:00.000Z");
});
