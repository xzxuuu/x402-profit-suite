import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJournal, journalIsBalanced, loadLedgerFromDatabase, recordEarnMicrosInDatabase } from "../src/kernel/accounting.js";
import { recordTrade } from "../src/ledger.js";
import { databaseReadiness, getDatabase, openDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { migrateDirectory } from "../src/kernel/migration.js";
import { approveProposal, createProposal, executeApprovedProposal, expireProposals, getProposal } from "../src/kernel/proposals.js";
import { assertProposalPolicy } from "../src/kernel/policy.js";
import { acquireJobLock, releaseJobLock } from "../src/kernel/locks.js";
import { createFreelanceJob, reconcileFreelancePayment, setFreelanceReviewStatus, transitionFreelanceJob } from "../src/kernel/jobs.js";
import { registerSecurityTarget, assertAuthorizedTarget } from "../src/kernel/security.js";
import { openPaperPosition } from "../src/kernel/assets.js";
import { connector, assertConnectorUse } from "../src/kernel/connectors.js";
import { runModel } from "../src/agents/model.js";
import { validateProductProvenance } from "../src/kernel/products.js";
import { getUnitState, setUnitStatus } from "../src/kernel/unit-state.js";
import { runUnitCycle } from "../src/agents/cycle.js";

function tempRoot(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function legacyFixture() {
  return {
    startedAt: "2026-01-01T00:00:00.000Z",
    startingCapital: 100,
    opsSpent: 1,
    x402Spent: 0.02,
    tradingPnl: -0.01,
    sellerEarned: 0.03,
    bountyEarned: 0,
    freelanceEarned: 0,
    spends: [{ ts: "2026-01-02T00:00:00.000Z", bucket: "ops", amount: 1, note: "synthetic ops", unit: "data" }, { ts: "2026-01-02T00:00:01.000Z", bucket: "x402", amount: 0.02, note: "synthetic buyer", unit: "payments" }],
    earns: [{ ts: "2026-01-03T00:00:00.000Z", source: "seller", amount: 0.03, note: "synthetic sale", unit: "payments" }],
    trades: [{ ts: "2026-01-04T00:00:00.000Z", symbol: "BTC", side: "long", sizeUsdc: 1, pnl: -0.01, note: "paper only" }],
    units: { stale: { spent: 999, earned: 999 } },
    halted: false,
  };
}

test("SQLite migration is balanced, hashed, archived, and idempotent", () => {
  const root = tempRoot("holdco-migration-");
  const examples = path.join(root, "examples");
  const dbFile = path.join(root, "runtime", "holdco.sqlite");
  mkdirSync(examples, { recursive: true });
  writeFileSync(path.join(root, "ledger.json"), JSON.stringify(legacyFixture()));
  writeFileSync(path.join(root, "meter.jsonl"), `${JSON.stringify({ ts: "2026-01-05T00:00:00.000Z", route: "GET /api/github-stats", network: "eip155:8453", amountUsdc: 0.02, ok: true, ms: 12, ref: "fixture" })}\n${JSON.stringify({ ts: "2026-01-05T00:00:01.000Z", route: "GET /api/github-stats", network: "eip155:8453", amountUsdc: 0.02, ok: false, ms: 4, ref: "fixture" })}\n`);
  writeFileSync(path.join(root, "queue.json"), JSON.stringify([{ id: "post-fixture", channel: "blog", text: "synthetic draft", status: "pending" }]));
  writeFileSync(path.join(examples, "fixture.md"), "synthetic immutable artifact\n");
  try {
    const first = migrateDirectory(root, dbFile);
    assert.equal(first.status, "completed");
    assert.equal(first.counts.meter, 2);
    const archive = path.join(root, "runtime", "archive", first.importId);
    assert.equal(readFileSync(path.join(archive, "ledger.json"), "utf8"), readFileSync(path.join(root, "ledger.json"), "utf8"));
    assert.equal(statSync(path.join(archive, "ledger.json")).mode & 0o777, 0o444);
    const db = openDatabase(dbFile, false);
    assert.equal(databaseReadiness(db).ready, true);
    assert.equal((db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number }).version, 9);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM research_agent_runs").get() as { n: number }).n, 0);
    assert.equal(journalIsBalanced(db), true);
    const ledger = loadLedgerFromDatabase(db);
    assert.equal(ledger.startingCapital, 100);
    assert.equal(ledger.opsSpent, 1);
    assert.equal(ledger.x402Spent, 0.02);
    assert.equal(ledger.sellerEarned, 0.03);
    assert.equal(ledger.tradingPnl, -0.01);
    assert.deepEqual(ledger.units, { data: { spent: 1, earned: 0 }, payments: { spent: 0.02, earned: 0.03 } });
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM meter_events").get() as { n: number }).n, 2);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM artifacts").get() as { n: number }).n, 1);
    db.close();
    const second = migrateDirectory(root, dbFile);
    assert.equal(second.status, "already-complete");
    assert.deepEqual(second.counts, first.counts);
    writeFileSync(path.join(root, "ledger.json"), JSON.stringify({ ...legacyFixture(), spends: legacyFixture().spends.map((entry, index) => index === 0 ? { ...entry, note: "tampered" } : entry) }));
    assert.throws(() => migrateDirectory(root, dbFile), /existing database spends do not reconcile/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("empty-volume migration creates and persists the balanced opening journal", () => {
  const root = tempRoot("holdco-empty-");
  const dbFile = path.join(root, "holdco.sqlite");
  try {
    const result = migrateDirectory(root, dbFile);
    assert.equal(result.status, "completed");
    const db = openDatabase(dbFile, false);
    const ledger = loadLedgerFromDatabase(db);
    assert.equal(ledger.startingCapital, 100);
    assert.equal(journalIsBalanced(db), true);
    assert.equal(databaseReadiness(db).ready, true);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM journal_transactions").get() as { n: number }).n, 1);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("journal validation occurs before insertion and failed transactions do not leave partial rows", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  assert.throws(() => createJournal(db, {
    id: "bad-journal",
    unitId: "data",
    source: "fixture",
    note: "bad fixture",
    createdAt: new Date().toISOString(),
    lines: [
      { account: "cash", unitId: "data", currency: "USDC", amountMicros: 1, direction: "debit" },
      { account: "broken", unitId: "data", currency: "USDC", amountMicros: -1, direction: "credit" },
    ],
  }));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM journal_transactions WHERE id='bad-journal'").get() as { n: number }).n, 0);
  assert.equal(journalIsBalanced(db), true);
  assert.throws(() => createJournal(db, {
    id: "mixed-currency-journal",
    unitId: "data",
    source: "fixture",
    note: "currency mismatch",
    createdAt: new Date().toISOString(),
    lines: [
      { account: "cash", unitId: "data", currency: "USD", amountMicros: 1, direction: "debit" },
      { account: "revenue", unitId: "data", currency: "USDC", amountMicros: 1, direction: "credit" },
    ],
  }), /not balanced/);
  assert.equal(journalIsBalanced(db), true);
});

test("proposal approval, canonical hash verification, expiry policy, and paper-only policy are enforced", async () => {
  resetDatabaseForTests();
  const proposal = createProposal({ unitId: "data", actionType: "create_artifact", riskClass: "local_artifact", target: { report: "fixture" }, payload: { value: "synthetic" }, expectedResult: "create one local artifact", evidenceRefs: ["fixture:1"], idempotencyKey: "proposal-fixture-1" });
  const approved = approveProposal(proposal.id, "owner", "synthetic approval", proposal.proposalHash, "approval-fixture-1");
  assert.equal(approved.status, "approved");
  const result = await executeApprovedProposal(proposal.id, async () => ({ receipt: { kind: "synthetic" } }), "owner", proposal.proposalHash);
  assert.equal(result.status, "completed");
  assert.equal(getProposal(proposal.id)?.status, "completed");

  const tampered = createProposal({ unitId: "data", actionType: "create_artifact", riskClass: "local_artifact", target: { report: "tampered" }, payload: { value: "synthetic" }, expectedResult: "create one local artifact", evidenceRefs: ["fixture:2"], idempotencyKey: "proposal-fixture-2" });
  getDatabase().prepare("UPDATE proposals SET proposal_hash='0000000000000000000000000000000000000000000000000000000000000000' WHERE id=?").run(tampered.id);
  assert.throws(() => approveProposal(tampered.id, "owner", "bad", tampered.proposalHash, "approval-fixture-2"), /proposal hash mismatch/);
  assert.throws(() => assertProposalPolicy({ unitId: "markets", actionType: "financial_trade", riskClass: "financial", target: {}, payload: {}, expectedResult: "no", evidenceRefs: [] }), /financial/);
  const waiting = createProposal({ unitId: "data", actionType: "read_snapshot", riskClass: "read_only", target: { source: "fixture" }, payload: {}, expectedResult: "read", evidenceRefs: [], idempotencyKey: "proposal-waiting" });
  await assert.rejects(() => executeApprovedProposal(waiting.id, async () => ({ receipt: { unexpected: true } })), /matching owner approval|not approved/);
  await assert.rejects(() => runModel({ task: "fixture", input: { CDP_API_KEY_ID: "synthetic-not-a-secret" }, constraints: [] }), /secret-like/);
  await assert.rejects(() => runModel({ task: "fixture", input: { value: "synthetic" }, constraints: ["GITHUB_TOKEN=synthetic-not-a-secret"] }), /secret-like/);
  const local = connector("local-artifact");
  assert.throws(() => assertConnectorUse(local, "unexpected-destination", "local_artifact", true, "connector-fixture"), /destination/);

  const alreadyApproved = createProposal({ unitId: "data", actionType: "create_artifact", riskClass: "local_artifact", target: { report: "hash-check" }, payload: { value: "synthetic" }, expectedResult: "create one local artifact", evidenceRefs: [], idempotencyKey: "proposal-hash-check" });
  approveProposal(alreadyApproved.id, "owner", "first approval", alreadyApproved.proposalHash, "approval-hash-check");
  assert.throws(() => approveProposal(alreadyApproved.id, "owner", "wrong hash", "0".repeat(64), "approval-hash-check-replay"), /proposal hash mismatch/);
  assert.throws(() => createProposal({ unitId: "data", actionType: "read_snapshot", riskClass: "read_only", target: {}, payload: {}, expectedResult: "read", evidenceRefs: [], idempotencyKey: "proposal-invalid-expiry", expiresAt: "not-a-timestamp" }), /valid future timestamp/);
  const expiring = createProposal({ unitId: "data", actionType: "read_snapshot", riskClass: "read_only", target: { source: "expiry-fixture" }, payload: {}, expectedResult: "expire", evidenceRefs: ["fixture:expiry"], idempotencyKey: "proposal-expiry-fixture" });
  getDatabase().prepare("UPDATE proposals SET expires_at=? WHERE id=?").run(new Date(Date.now() - 1_000).toISOString(), expiring.id);
  assert.equal(expireProposals(), 1);
  assert.equal(getProposal(expiring.id)?.status, "expired");
  const expiryEvent = getDatabase().prepare("SELECT payload_json FROM events WHERE action='proposal_expired' AND idempotency_key=?").get(`proposal-expired:${expiring.id}`) as { payload_json: string };
  assert.match(expiryEvent.payload_json, new RegExp(expiring.proposalHash));
  assert.equal(expireProposals(), 0);
});

test("migration rejects conflicting re-imports instead of returning stale source rows", () => {
  const root = tempRoot("holdco-conflict-");
  const dbFile = path.join(root, "holdco.sqlite");
  try {
    writeFileSync(path.join(root, "queue.json"), JSON.stringify([{ id: "queue-fixture", channel: "blog", text: "first", status: "pending" }]));
    migrateDirectory(root, dbFile);
    writeFileSync(path.join(root, "queue.json"), JSON.stringify([{ id: "queue-fixture", channel: "blog", text: "tampered", status: "pending" }]));
    assert.throws(() => migrateDirectory(root, dbFile), /conflicts with imported queue\/queue-fixture/);
    const db = openDatabase(dbFile, false);
    const row = db.prepare("SELECT payload_json FROM import_records WHERE collection='queue' AND source_id='queue-fixture'").get() as { payload_json: string };
    assert.match(row.payload_json, /first/);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("data-product provenance requires bounded, reproducible delivery metadata", () => {
  const valid = {
    productId: "weekly-brief",
    schemaVersion: "weekly-v1",
    sources: ["api.github.com", "api.coingecko.com"],
    retrievedAt: "2026-01-01T00:00:00.000Z",
    freshness: "fresh" as const,
    disclaimer: "Paper observations only.",
    deterministicFixture: "examples/weekly-fixture.md",
    deliveryFormat: "markdown" as const,
  };
  assert.doesNotThrow(() => validateProductProvenance(valid));
  assert.throws(() => validateProductProvenance({ ...valid, retrievedAt: "not-a-date" }), /retrievedAt/);
  assert.throws(() => validateProductProvenance({ ...valid, deliveryFormat: "html" as never }), /delivery format/);
  assert.throws(() => validateProductProvenance({ ...valid, metadata: { bad: Number.NaN } }), /non-finite/);
});

test("job locks serialize cycle work and vertical boundaries remain explicit", () => {
  resetDatabaseForTests();
  const first = acquireJobLock("cycle:data", 60_000, "fixture-owner-1");
  assert.throws(() => acquireJobLock("cycle:data", 60_000, "fixture-owner-2"), /already held/);
  releaseJobLock(first);
  const second = acquireJobLock("cycle:data", 60_000, "fixture-owner-2");
  releaseJobLock(second);

  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  const job = createFreelanceJob({ platform: "fixture-platform", title: "Synthetic delivery", scope: "fixture scope", acceptanceCriteria: ["fixture passes"], amountMicros: 100_000, currency: "USDC" });
  assert.equal(transitionFreelanceJob(job.id, "qualified").status, "qualified");
  assert.throws(() => setFreelanceReviewStatus(job.id, "approved"), /while a job is in review/);
  assert.throws(() => transitionFreelanceJob(job.id, "paid"), /invalid job transition/);
  for (const status of ["proposal", "accepted", "in_progress", "review"] as const) transitionFreelanceJob(job.id, status);
  assert.throws(() => transitionFreelanceJob(job.id, "delivered"), /approved human review/);
  setFreelanceReviewStatus(job.id, "approved");
  transitionFreelanceJob(job.id, "delivered");
  assert.equal(transitionFreelanceJob(job.id, "paid", { paymentRef: "public-payment-fixture" }).status, "paid");
  const reconciled = reconcileFreelancePayment(job.id, "public-payment-fixture");
  assert.equal(reconciled.reconciliationStatus, "reconciled");
  assert.equal(loadLedgerFromDatabase(getDatabase()).freelanceEarned, 0.1);
  assert.equal(recordEarnMicrosInDatabase(getDatabase(), "freelance", 100_000, "same payment", "freelance", "freelance:public-payment-fixture").inserted, false);
  const target = registerSecurityTarget({ id: "fixture-target", program: "synthetic-program", owner: "synthetic-owner", inScope: ["repo:fixture/project"], outOfScope: ["prod:fixture"], allowedMethods: ["code-review"], rateLimitPerMinute: 10, disclosureChannel: "https://example.test/disclose", authorizationEvidence: "fixture-authorization", authorizationExpiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(assertAuthorizedTarget(target.id, "repo:fixture/project", "code-review").id, target.id);
  assert.throws(() => assertAuthorizedTarget(target.id, "repo:other/project", "code-review"), /outside/);
  assert.equal(openPaperPosition({ asset: "BTC", chain: "bitcoin", side: "long", quantityAtomic: "1", decimals: 8, entryUsdMicros: 100_000_000 }).unitId, "markets");
  assert.throws(() => recordTrade("BTC", "long", 6, 0, "oversize direct paper trade"), /size \$6/);
});

test("unit lifecycle state persists and paused or killed units do not cycle", async () => {
  resetDatabaseForTests();
  assert.equal(getUnitState("data").status, "active");
  assert.equal(setUnitStatus("data", "paused", "fixture pause").status, "paused");
  assert.equal(getUnitState("data").status, "paused");
  const statusEvent = getDatabase().prepare("SELECT payload_json FROM events WHERE action='unit_status_changed' ORDER BY created_at DESC LIMIT 1").get() as { payload_json: string };
  assert.match(statusEvent.payload_json, /fixture pause/);
  assert.deepEqual(await runUnitCycle("data"), { unitId: "data", status: "skipped" });
  assert.throws(() => createProposal({ unitId: "data", actionType: "read_snapshot", riskClass: "read_only", target: {}, payload: {}, expectedResult: "must not be created", evidenceRefs: [], idempotencyKey: "proposal-paused-unit" }), /unit data is paused/);
  assert.throws(() => setUnitStatus("kernel", "paused"), /kernel unit cannot/);
  assert.equal(setUnitStatus("data", "killed").status, "killed");
  assert.deepEqual(await runUnitCycle("data"), { unitId: "data", status: "skipped" });
  assert.throws(() => createProposal({ unitId: "data", actionType: "read_snapshot", riskClass: "read_only", target: {}, payload: {}, expectedResult: "must not be created", evidenceRefs: [], idempotencyKey: "proposal-killed-unit" }), /unit data is killed/);
});

test("crypto and security evidence never enters the legacy model-assisted cycle", async () => {
  resetDatabaseForTests();
  if (getUnitState("security").status !== "active") setUnitStatus("security", "active", "fixture activates local security review");
  const target = registerSecurityTarget({
    id: "model-boundary-fixture", program: "synthetic-program", owner: "synthetic-owner",
    inScope: ["repo:owned/project"], outOfScope: [], allowedMethods: ["code-review"],
    rateLimitPerMinute: 1, disclosureChannel: "https://example.test/disclose",
    authorizationEvidence: "private authorization packet must never reach the model",
    authorizationExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  assert.equal(target.status, "active");
  const beforeModels = getDatabase().prepare("SELECT COUNT(*) AS n FROM model_runs").get();
  const beforeProposals = getDatabase().prepare("SELECT COUNT(*) AS n FROM proposals").get();

  assert.deepEqual(await runUnitCycle("data"), { unitId: "data", status: "skipped" });
  assert.deepEqual(await runUnitCycle("security"), { unitId: "security", status: "skipped" });
  assert.deepEqual(getDatabase().prepare("SELECT COUNT(*) AS n FROM model_runs").get(), beforeModels);
  assert.deepEqual(getDatabase().prepare("SELECT COUNT(*) AS n FROM proposals").get(), beforeProposals);
  assert.equal((getDatabase().prepare("SELECT authorization_evidence FROM security_targets WHERE id=?").get(target.id) as { authorization_evidence: string }).authorization_evidence, "private authorization packet must never reach the model");
});

test("paused or killed units cannot start approved proposals and can resume after reactivation", async () => {
  for (const blockedStatus of ["paused", "killed"] as const) {
    resetDatabaseForTests();
    setUnitStatus("data", "active", "synthetic execution fixture setup");
    const proposal = createProposal({ unitId: "data", actionType: "create_artifact", riskClass: "local_artifact", target: { report: "lifecycle-fixture" }, payload: {}, expectedResult: "create synthetic artifact", evidenceRefs: ["fixture:lifecycle"], idempotencyKey: `execution-unit-${blockedStatus}` });
    const approved = approveProposal(proposal.id, "owner", "synthetic review", proposal.proposalHash);
    setUnitStatus("data", blockedStatus, "synthetic stop before execution");
    const eventsBefore = getDatabase().prepare("SELECT * FROM events ORDER BY id").all();
    const approvalsBefore = getDatabase().prepare("SELECT * FROM approvals ORDER BY id").all();
    let calls = 0;
    const executor = async () => { calls += 1; return { receipt: { kind: "synthetic" } }; };

    await assert.rejects(() => executeApprovedProposal(proposal.id, executor, "owner", proposal.proposalHash), new RegExp(`unit data is ${blockedStatus}`));
    assert.equal(calls, 0);
    assert.deepEqual(getProposal(proposal.id), approved);
    assert.deepEqual(getDatabase().prepare("SELECT * FROM events ORDER BY id").all(), eventsBefore);
    assert.deepEqual(getDatabase().prepare("SELECT * FROM approvals ORDER BY id").all(), approvalsBefore);

    setUnitStatus("data", "active", "synthetic explicit reactivation");
    assert.equal((await executeApprovedProposal(proposal.id, executor, "owner", proposal.proposalHash)).status, "completed");
    assert.equal(calls, 1);
    assert.equal(getProposal(proposal.id)?.status, "completed");
    await assert.rejects(() => executeApprovedProposal(proposal.id, executor), /not approved/);
    assert.equal(calls, 1);
  }
});

test("a proposal cannot be approved after its unit is archived", () => {
  resetDatabaseForTests();
  setUnitStatus("data", "active", "synthetic approval fixture setup");
  const proposal = createProposal({ unitId: "data", actionType: "create_artifact", riskClass: "local_artifact", target: { report: "archive-approval-fixture" }, payload: {}, expectedResult: "create synthetic artifact", evidenceRefs: ["fixture:archive-approval"], idempotencyKey: "archive-approval-fixture" });
  setUnitStatus("data", "archived", "synthetic archive before approval");
  const approvalsBefore = getDatabase().prepare("SELECT * FROM approvals ORDER BY id").all();
  const eventsBefore = getDatabase().prepare("SELECT * FROM events ORDER BY id").all();
  assert.throws(() => approveProposal(proposal.id, "owner", "synthetic approval", proposal.proposalHash), /unit data is archived/);
  assert.deepEqual(getProposal(proposal.id)?.status, "pending_approval");
  assert.deepEqual(getDatabase().prepare("SELECT * FROM approvals ORDER BY id").all(), approvalsBefore);
  assert.deepEqual(getDatabase().prepare("SELECT * FROM events ORDER BY id").all(), eventsBefore);
  setUnitStatus("data", "active", "synthetic explicit reactivation");
  assert.equal(approveProposal(proposal.id, "owner", "synthetic approval", proposal.proposalHash).status, "approved");
});

test.after(() => {
  closeDatabaseForTests();
});
