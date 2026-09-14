import test from "node:test";
import assert from "node:assert/strict";
import { listArtifactSummaries } from "../src/kernel/artifact-summaries.js";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";

test("artifact summaries preserve evidence identity while omitting paths, metadata, contents, and IDs", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const insert = db.prepare("INSERT INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json) VALUES (?, 'data', ?, ?, ?, ?, ?, 'active', ?)");
  insert.run("artifact-older-private-id", "report", "data/private/customer-older.json", "a".repeat(64), "report-v1", "2026-01-01T00:00:00.000Z", '{"customer":"older-secret"}');
  insert.run("artifact-newer-private-id", "readme_audit", "data/private/customer-newer.json", "b".repeat(64), "audit-v2", "2026-01-02T00:00:00.000Z", '{"customer":"newer-secret"}');

  const artifacts = listArtifactSummaries(1, db);
  assert.deepEqual(artifacts, [{
    unitId: "data",
    kind: "readme_audit",
    sha256: "b".repeat(64),
    schemaVersion: "audit-v2",
    createdAt: "2026-01-02T00:00:00.000Z",
    retention: "active",
  }]);
  const serialized = JSON.stringify(artifacts);
  assert.ok(!serialized.includes("customer-newer"));
  assert.ok(!serialized.includes("newer-secret"));
  assert.ok(!serialized.includes("private-id"));
  assert.ok(!serialized.includes('"path"'));
  assert.ok(!serialized.includes('"metadata"'));
  assert.throws(() => listArtifactSummaries(0, db), /limit/);
  assert.throws(() => listArtifactSummaries(51, db), /limit/);
});

test.after(() => closeDatabaseForTests());
