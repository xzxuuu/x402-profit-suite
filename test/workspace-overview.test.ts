import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { createFreelanceJob } from "../src/kernel/jobs.js";
import { workspaceOverview } from "../src/control/overview.js";
import { setUnitStatus } from "../src/kernel/unit-state.js";

test("workspace overview is read-only and exposes only the homepage DTO", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  createFreelanceJob({
    id: "fixture-job",
    platform: "private-platform",
    title: "private title",
    scope: "secret-like scope that must stay in the repository",
    acceptanceCriteria: ["private acceptance criterion"],
    amountMicros: 12_345_678,
    currency: "USD",
    dueAt: "2026-12-01T00:00:00.000Z",
    artifactRefs: ["private/path/report.md"],
  });
  db.prepare("INSERT INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json) VALUES ('private-id', 'data', 'report', 'private/path/report.md', ?, 'report-v1', '2026-01-01T00:00:00.000Z', 'active', ?)").run("a".repeat(64), JSON.stringify({ private: "ultra-private-metadata-marker" }));
  setUnitStatus("freelance", "archived", "return fixture lane to archive");
  const before = db.prepare("SELECT total_changes() AS count").get();
  const value = workspaceOverview({ remote: true });

  assert.deepEqual(Object.keys(value).sort(), ["workSummary", "attention", "artifactSummaries", "autonomyRuns", "buildNotes", "freelanceNext", "paymentMetrics", "portfolio", "proposalCounts", "recentEvents", "researchAgentRuns", "revenue", "revenuePipeline", "units", "workspaceBoundaries", "writeMode"].sort());
  assert.deepEqual(Object.keys(value.units[0]).sort(), ["defaultRisk", "id", "mandate", "name", "status"].sort());
  assert.deepEqual(Object.keys(value.freelanceNext[0]).sort(), ["action", "dueAt", "id", "overdue", "status"].sort());
  assert.deepEqual(Object.keys(value.paymentMetrics[0]).sort(), ["calls", "completionPct", "meteredValueUsdc", "price", "productName", "route", "successes"].sort());
  assert.deepEqual(Object.keys(value.workspaceBoundaries[0]).sort(), ["detail", "id", "label", "state", "tone"].sort());
  assert.equal(value.workspaceBoundaries.find(row => row.id === "workspace-access")?.state, "Owner authenticated");
  assert.equal(value.workspaceBoundaries.find(row => row.id === "workspace-writes")?.state, "Disabled");
  assert.equal(value.workspaceBoundaries.find(row => row.id === "financial-execution")?.state, "Disabled");
  assert.deepEqual(value.revenuePipeline.opportunities, []);
  assert.deepEqual(value.revenuePipeline.recentRuns, []);
  assert.equal(value.revenuePipeline.enabled, false);
  assert.deepEqual(value.researchAgentRuns, []);
  assert.match(value.revenuePipeline.accountingSeparation, /recognized revenue/);
  assert.equal(value.portfolio.capital.totalPlanningEnvelopeUsdc, "100.000000");
  assert.equal(value.portfolio.scorecards.find(row => row.unitId === "freelance")?.signal, "hold");
  assert.ok(value.portfolio.capital.doctrine.some(row => row.name === "No implied authority"));
  assert.ok(!JSON.stringify(value).includes("private-platform"));
  assert.ok(!JSON.stringify(value).includes("private title"));
  assert.ok(!JSON.stringify(value).includes("secret-like scope"));
  assert.ok(!JSON.stringify(value).includes("private/path"));
  assert.ok(!JSON.stringify(value).includes("private acceptance"));
  assert.ok(!JSON.stringify(value).includes("ultra-private-metadata-marker"));
  assert.deepEqual(db.prepare("SELECT total_changes() AS count").get(), before);
});

test("the focused attention queue excludes archived work while its complete archive projection remains available", () => {
  resetDatabaseForTests();
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  for (let i = 0; i < 35; i++) createFreelanceJob({ id: `attention-job-${i}`, platform: "fixture", title: "Private job", scope: "Private scope", acceptanceCriteria: ["Done"], amountMicros: 1, currency: "USD" });
  setUnitStatus("freelance", "archived", "return fixture lane to archive");
  const value = workspaceOverview({ remote: true });
  assert.equal(value.attention.counts.next, 0);
  assert.ok(value.attention.items.every(item => item.unitId === "data" || item.unitId === "security"));
  assert.ok(value.attention.total < 35 + value.portfolio.governanceDebt.total);
  assert.equal(value.freelanceNext.length, 20);
  assert.deepEqual(value.workSummary, { totalOpen: 35, loaded: 20 });
});

test.after(() => closeDatabaseForTests());
