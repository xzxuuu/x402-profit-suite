import test from "node:test";
import assert from "node:assert/strict";
import type { Artifact } from "../src/kernel/types.js";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { listAutonomyRuns, runAutonomy, spotShadow, yieldShadow } from "../src/kernel/autonomy.js";
import { portfolioOverview } from "../src/kernel/portfolio.js";
import { assertProposalPolicy, canExecuteProposal } from "../src/kernel/policy.js";

const now = new Date("2026-09-19T12:00:00.000Z");
const fresh = "2026-09-19T11:59:00.000Z";
const spotQuote = { generatedAt: fresh, rows: [{ verdict: "WATCH-paper-only", liquidityUsd: 100_000, volume24h: 200, netBps: 12 }] };
const yieldQuote = { apyPct: 4, gate: { canFund: false, externalRevenue: 1, tranche1Target: 500 } };

test("shadow lanes distinguish fresh, stale, missing, and gated inputs", () => {
  assert.equal(spotShadow(spotQuote, now).verdict, "eligible");
  assert.equal(spotShadow({ ...spotQuote, generatedAt: "2026-09-19T11:40:00.000Z" }, now).verdict, "insufficient_data");
  assert.equal(spotShadow({ ...spotQuote, generatedAt: "2026-09-19T12:10:00.000Z" }, now).verdict, "insufficient_data");
  assert.equal(spotShadow({ ...spotQuote, rows: [{ ...spotQuote.rows[0], verdict: "no-edge" }] }, now).verdict, "ineligible");
  assert.equal(spotShadow(null, now).verdict, "insufficient_data");
  assert.equal(yieldShadow(yieldQuote, fresh, now).verdict, "ineligible");
  assert.equal(yieldShadow({ ...yieldQuote, gate: { ...yieldQuote.gate, canFund: true } }, fresh, now).verdict, "eligible");
  assert.equal(yieldShadow(yieldQuote, "2026-09-19T11:40:00.000Z", now).verdict, "insufficient_data");
  assert.equal(yieldShadow(null, null, now).verdict, "insufficient_data");
});

test("one-shot run selects evidence-backed local work, renders a preview, and is duplicate-safe", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES ('autonomy-earn','2026-09-19T00:00:00Z','seller',1000000,'synthetic','payments','USDC')").run();
  const written: Array<{ unit: string; kind: string; content: string; extension: string | undefined }> = [];
  const artifact = ((unit: string, kind: string, content: string, _schema: string, _metadata: object, extension?: string) => {
    written.push({ unit, kind, content, extension });
    return { id: `artifact-${written.length}`, unitId: unit, kind, path: `synthetic/${written.length}`, sha256: "a".repeat(64), schemaVersion: "test", createdAt: new Date().toISOString(), retention: "active", metadata: {} } as Artifact;
  }) as typeof import("../src/kernel/artifacts.js").createArtifact;
  const deps = { artifact, spot: async () => spotQuote as Awaited<ReturnType<typeof import("../src/services/arb-scan.js").arbScan>>, yield: async () => yieldQuote as Awaited<ReturnType<typeof import("../src/treasury.js").treasuryQuote>> };
  const before = db.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number };
  const journalBefore = db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get() as { n: number };
  const first = await runAutonomy("autonomy-test-1", deps);
  assert.equal(first.status, "completed");
  assert.equal(first.action, "autonomy_assessment");
  assert.equal(first.unitId, "payments");
  assert.match(first.inputSha256, /^[a-f0-9]{64}$/);
  assert.equal(written.length, 2);
  assert.equal(written[0].kind, "autonomy_site_preview");
  assert.equal(written[0].extension, "html");
  assert.match(written[0].content, /Local preview only/);
  assert.match(written[0].content, /Proposed diff/);
  assert.match(written[0].content, /Rollback target/);
  assert.match(written[0].content, /<style>:root/);
  assert.match(written[0].content, /Operating meter:/);
  assert.doesNotMatch(written[0].content, /<script src="\/index.js"/);
  assert.equal((await runAutonomy("autonomy-test-1", deps)).id, first.id);
  assert.equal(written.length, 2);
  assert.equal(listAutonomyRuns(db)[0].id, first.id);
  assert.deepEqual(db.prepare("SELECT COUNT(*) AS n FROM trades").get(), before);
  assert.deepEqual(db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(), journalBefore);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE risk_class IN ('external_write','financial')").get() as { n: number }).n, 0);
});

test("missing evidence skips selection; paused units are not selected; artifact failure is audited", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const fakeArtifact = (() => ({ id: "preview", unitId: "growth", kind: "preview", path: "synthetic", sha256: "b".repeat(64), schemaVersion: "test", createdAt: new Date().toISOString(), retention: "active", metadata: {} } as Artifact)) as typeof import("../src/kernel/artifacts.js").createArtifact;
  const deps = { artifact: fakeArtifact, spot: async () => { throw new Error("feed unavailable"); }, yield: async () => { throw new Error("feed unavailable"); } };
  const skipped = await runAutonomy("autonomy-test-skip", deps);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.verdict, "insufficient_data");
  assert.equal(skipped.shadow[1].verdict, "insufficient_data");
  db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES ('autonomy-earn-2','2026-09-19T00:00:00Z','seller',1000000,'synthetic','payments','USDC')").run();
  db.prepare("UPDATE units SET status='paused' WHERE id='payments'").run();
  assert.equal(portfolioOverview(db).decisionBriefs.find((item) => item.unitId === "payments")?.prompt, "consider_pausing");
  const paused = await runAutonomy("autonomy-test-paused", deps);
  assert.equal(paused.status, "skipped");
  db.prepare("UPDATE units SET status='active' WHERE id='payments'").run();
  const failed = await runAutonomy("autonomy-test-fail", { ...deps, artifact: (() => { throw new Error("synthetic artifact failure"); }) as typeof fakeArtifact });
  assert.equal(failed.status, "failed");
  assert.match(failed.reason, /synthetic artifact failure/);
  assert.equal((db.prepare("SELECT outcome FROM events WHERE id=?").get(`event-${failed.id}`) as { outcome: string }).outcome, "failed");
});

test("autonomy cannot turn shadow financial or external actions into executable proposals", () => {
  for (const actionType of ["financial_trade", "yield_deposit", "transfer_funds"]) {
    assert.throws(() => assertProposalPolicy({ unitId: "markets", actionType, riskClass: "financial", target: {}, payload: {}, expectedResult: "test", evidenceRefs: [] }), /financial actions are disabled/);
  }
  assert.equal(canExecuteProposal("approved", "financial", new Date(Date.now() + 60_000).toISOString(), true).ok, false);
  assert.equal(canExecuteProposal("pending_approval", "external_write", new Date(Date.now() + 60_000).toISOString(), false).ok, false);
});

test.after(() => closeDatabaseForTests());
