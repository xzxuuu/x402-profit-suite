import test from "node:test";
import assert from "node:assert/strict";
import { listAuditEvents } from "../src/kernel/audit.js";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";

test("audit summaries are bounded, newest-first, and omit sensitive event internals", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const insert = db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, 'data', ?, ?, ?, ?, ?, ?, ?)");
  insert.run("older", "agent", "proposal_created", "private-idempotency-older", "completed", '{"secret":"payload-older"}', '["evidence-older"]', "2026-01-01T00:00:00.000Z");
  insert.run("newer", "owner", "proposal_approved", "private-idempotency-newer", "completed", '{"secret":"payload-newer"}', '["evidence-newer"]', "2026-01-02T00:00:00.000Z");

  const events = listAuditEvents(1, db);
  assert.deepEqual(events, [{
    unitId: "data",
    actor: "owner",
    action: "proposal_approved",
    outcome: "completed",
    createdAt: "2026-01-02T00:00:00.000Z",
  }]);
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes("private-idempotency"));
  assert.ok(!serialized.includes("payload-newer"));
  assert.ok(!serialized.includes("evidence-newer"));
  assert.ok(!serialized.includes('"id"'));
  assert.throws(() => listAuditEvents(0, db), /limit/);
  assert.throws(() => listAuditEvents(51, db), /limit/);
});

test.after(() => closeDatabaseForTests());
