import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Artifact } from "../src/kernel/types.js";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { acquireJobLock, releaseJobLock } from "../src/kernel/locks.js";
import { earningFingerprint, earningIdentities } from "../src/kernel/receipt-classifications.js";
import {
  latestRevenuePipelineOpportunities,
  listRevenuePipelineRuns,
  nextRevenuePipelineAt,
  rankRevenueOpportunities,
  revenuePipelineDayKey,
  reconcileBountyListings,
  runRevenuePipeline,
  startRevenuePipelineScheduler,
  taskBountyStatus,
  type MarketObservation,
  type BountyBoardObservation,
  type RevenueOpportunity,
} from "../src/kernel/revenue-pipeline.js";

const now = new Date("2026-09-20T08:00:00.000Z");
const day = revenuePipelineDayKey(now);
const freshMarket: MarketObservation = {
  snapshotId: "market-fixture",
  sha256: "c".repeat(64),
  observedAt: now.toISOString(),
  source: "CoinGecko fixture",
  sourceUrl: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin%2Cethereum%2Csolana&vs_currencies=usd&include_24hr_change=true",
  rows: [{ asset: "bitcoin", usd: 60_000, change24h: 1.25 }, { asset: "ethereum", usd: 2_500, change24h: -0.5 }],
};
const marketReader = async () => freshMarket;
const nowFn = () => new Date(now);
function fakeArtifact(writes: Array<{ unit: string; kind: string; content: string }>) {
  return ((unit: string, kind: string, content: string) => {
    writes.push({ unit, kind, content });
    return { id: `artifact-${writes.length}`, unitId: unit, kind, path: "private/path", sha256: "d".repeat(64), schemaVersion: "test", createdAt: now.toISOString(), retention: "active", metadata: {} } as Artifact;
  }) as typeof import("../src/kernel/artifacts.js").createArtifact;
}
function addReceipt(options: { unit?: string; at?: string; classification?: string; sourceId?: string } = {}) {
  const db = getDatabase();
  const earnId = `pipeline-earn-${options.sourceId ?? "one"}`;
  db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES (?,?,?,?,?,?,?)").run(earnId, options.at ?? now.toISOString(), "seller", 1_000_000, "test fixture", options.unit ?? "data", "USDC");
  const earning = earningIdentities(db).find((row) => row.id === earnId)!;
  const tx = createHash("sha256").update(options.sourceId ?? earnId).digest("hex");
  const payload = {
    earnId,
    fingerprint: earningFingerprint(earning),
    category: options.classification ?? "external_customer",
    settlementRef: `eip155:8453:0x${tx}:1`,
    independentPayerConfirmed: (options.classification ?? "external_customer") === "external_customer",
    source: "owner:local-receipt-review-v1",
    recordedAt: options.at ?? now.toISOString(),
  };
  db.prepare("INSERT INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES ('receipt-classifications-v1',?,?,1,?,?)")
    .run(options.sourceId ?? earnId, "verified fixture", JSON.stringify(payload), payload.recordedAt);
  return { earnId, payload };
}

test("daily key and 09:00 scheduling use Amsterdam time across DST transitions", () => {
  assert.equal(revenuePipelineDayKey(new Date("2026-03-29T00:00:00.000Z")), "2026-03-29");
  assert.equal(nextRevenuePipelineAt(new Date("2026-03-29T00:00:00.000Z")).toISOString(), "2026-03-29T07:00:00.000Z");
  assert.equal(nextRevenuePipelineAt(new Date("2026-03-29T07:10:00.000Z")).toISOString(), "2026-03-30T07:00:00.000Z");
  assert.equal(nextRevenuePipelineAt(new Date("2026-10-25T00:00:00.000Z")).toISOString(), "2026-10-25T08:00:00.000Z");
});

test("TaskBounty status must be explicit and duplicate targets reconcile deterministically", () => {
  assert.equal(taskBountyStatus(undefined), "unknown");
  assert.equal(taskBountyStatus(null), "unknown");
  assert.equal(taskBountyStatus("pending"), "unknown");
  assert.equal(taskBountyStatus("open"), "open");
  const listing = { id: "task-1", title: "Security review", url: "https://github.com/example/repo/issues/1", status: "open" as const, securityRelevant: true, bountyCents: 10_000 };
  assert.deepEqual(reconcileBountyListings([listing, { ...listing }]), [listing]);
  const conflicting = reconcileBountyListings([listing, { ...listing, bountyCents: 20_000 }]);
  assert.equal(conflicting.length, 1);
  assert.equal(conflicting[0].status, "conflicting");
  assert.equal(conflicting[0].bountyCents, null);
});

test("ranking is deterministic, follows the documented factor order, ties by offer key, and does not mutate input", () => {
  const opportunity = (offerKey: string, deliveryReadiness: number, knownCosts: RevenueOpportunity["rankFactors"]["knownCosts"]): RevenueOpportunity => ({
    id: offerKey, runId: "r", unitId: "data", offerKey, buyerHypothesis: "b", offerHypothesis: "o", evidence: [], freshness: "fresh", pricingHypothesis: "p", knownCosts: [], unknownCosts: [], status: "eligible", statusReason: "eligible", ownerInputNeeded: [], policyGates: [], artifactRefs: [],
    rankFactors: { timeToCashDays: null, deliveryReadiness, repeatability: "unproven", effortHours: null, knownCosts, risk: "low" },
  });
  const input = [opportunity("z-last", 50, "low"), opportunity("b-first", 70, "unknown"), opportunity("a-tie", 70, "unknown"), opportunity("blocked", 100, "low")];
  input[3].status = "insufficient_data";
  assert.deepEqual(rankRevenueOpportunities(input).map((item) => item.offerKey), ["a-tie", "b-first", "z-last", "blocked"]);
  assert.deepEqual(input.map((item) => item.offerKey), ["z-last", "b-first", "a-tie", "blocked"]);
});

test("missing buyer evidence records only Crypto Intelligence and Authorized Security and skips without accounting changes", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  db.prepare("INSERT INTO meter_events(id,ts,route,network,amount_micros,ok,ms,ref) VALUES ('meter-only',?,'GET /api/signal-pack','eip155:8453',50000,1,12,'')").run(now.toISOString());
  db.prepare("INSERT INTO trades(id,ts,symbol,side,size_micros,pnl_micros,note) VALUES ('paper-loss',?,'TEST','long',5000000,-80000,'paper only')").run(now.toISOString());
  const before = {
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
    meters: db.prepare("SELECT COUNT(*) AS n FROM meter_events").get(),
  };
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  let reads = 0;
  const run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader: async () => { reads++; return freshMarket; }, artifact: fakeArtifact(writes) });
  assert.equal(run.status, "skipped");
  assert.equal(run.policyVerdict, "skip");
  assert.equal(run.scope, "crypto-security-v2");
  assert.equal(run.opportunityCount, 2);
  assert.match(run.inputSha256 ?? "", /^[a-f0-9]{64}$/);
  assert.equal(reads, 1);
  assert.equal(writes.length, 0);
  const options = latestRevenuePipelineOpportunities(db);
  assert.equal(options.length, 2);
  assert.deepEqual([...new Set(options.map((item) => item.unitId))].sort(), ["data", "security"]);
  assert.equal(options.find((item) => item.unitId === "data")?.status, "insufficient_data");
  assert.equal(options.find((item) => item.unitId === "data")?.evidence.find((item) => item.label === "Buyer receipts")?.freshness, "missing");
  assert.equal(options.some((item) => ["payments", "markets", "treasury", "growth", "freelance", "labs", "kernel"].includes(item.unitId)), false);
  assert.deepEqual({
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
    meters: db.prepare("SELECT COUNT(*) AS n FROM meter_events").get(),
  }, before);
  assert.equal((db.prepare("SELECT trading_pnl_micros AS pnl FROM ledger_meta WHERE id=1").get() as { pnl: number }).pnl, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM proposals").get() && (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n, 0);
  assert.deepEqual(run.externalEffects, { messageSent: false, reportSubmitted: false, publicContentChanged: false, priceOrRouteChanged: false, spendOrSignature: false, tradeOrDeposit: false, accountingEntry: false });
});

test("fresh independently reviewed external receipt enables at most one local artifact; repeated key is durable and idempotent", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  addReceipt();
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  let reads = 0;
  const deps = { now: nowFn, marketReader: async () => { reads++; return freshMarket; }, artifact: fakeArtifact(writes) };
  const run = await runRevenuePipeline(`scheduled:${day}`, deps);
  assert.equal(run.status, "completed");
  assert.equal(run.policyVerdict, "eligible");
  assert.equal(run.opportunityCount, 2);
  assert.equal(run.artifact?.kind, "revenue-next-action");
  assert.equal(run.selectedOpportunityId?.split(":")[1], "data");
  assert.equal(writes.length, 1);
  assert.match(writes[0].content, /Local planning artifact only/);
  assert.match(writes[0].content, /crypto-market-observations/);
  assert.match(writes[0].content, /CoinGecko fixture/);
  assert.match(writes[0].content, /"usd": 60000/);
  assert.match(writes[0].content, /not an assessment of token safety/);
  assert.equal(reads, 1);
  assert.deepEqual(run.externalEffects, { messageSent: false, reportSubmitted: false, publicContentChanged: false, priceOrRouteChanged: false, spendOrSignature: false, tradeOrDeposit: false, accountingEntry: false });
  const replay = await runRevenuePipeline(`scheduled:${day}`, deps);
  assert.equal(replay.id, run.id);
  assert.equal(writes.length, 1);
  assert.equal(reads, 1);
  assert.equal(listRevenuePipelineRuns(db).length, 1);
  assert.equal(latestRevenuePipelineOpportunities(db).find((item) => item.unitId === "data")?.artifactRefs.length, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM spends").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get() as { n: number }).n, 2);
});

test("Treasury receipts remain historical and cannot re-enter the focused opportunity pipeline", async () => {
  resetDatabaseForTests();
  addReceipt({ unit: "treasury" });
  const db = getDatabase();
  const before = {
    earns: (db.prepare("SELECT COUNT(*) AS n FROM earns").get() as { n: number }).n,
    spends: (db.prepare("SELECT COUNT(*) AS n FROM spends").get() as { n: number }).n,
    trades: (db.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number }).n,
    journal: (db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get() as { n: number }).n,
  };
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  const run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, artifact: fakeArtifact(writes) });
  assert.equal(run.status, "skipped");
  assert.equal(run.opportunityCount, 2);
  assert.equal(run.selectedOpportunityId, null);
  assert.equal(writes.length, 0);
  assert.equal(latestRevenuePipelineOpportunities(db).some((item) => item.unitId === "treasury"), false);
  assert.deepEqual({
    earns: (db.prepare("SELECT COUNT(*) AS n FROM earns").get() as { n: number }).n,
    spends: (db.prepare("SELECT COUNT(*) AS n FROM spends").get() as { n: number }).n,
    trades: (db.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number }).n,
    journal: (db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get() as { n: number }).n,
  }, before);
  assert.deepEqual(run.externalEffects, { messageSent: false, reportSubmitted: false, publicContentChanged: false, priceOrRouteChanged: false, spendOrSignature: false, tradeOrDeposit: false, accountingEntry: false });
});

test("stale and conflicting receipt evidence fail closed; paused units remain ineligible", async () => {
  resetDatabaseForTests();
  const staleAt = new Date(now.getTime() - 91 * 86_400_000).toISOString();
  addReceipt({ at: staleAt });
  let run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader });
  assert.equal(run.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "data")?.evidence.find((item) => item.label === "Buyer receipts")?.freshness, "stale");

  resetDatabaseForTests();
  addReceipt();
  const staleMarket = { ...freshMarket, observedAt: new Date(now.getTime() - 25 * 3_600_000).toISOString() };
  run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader: async () => staleMarket });
  assert.equal(run.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "data")?.evidence.find((item) => item.label === "Public market snapshot")?.freshness, "stale");
  assert.deepEqual([...new Set(latestRevenuePipelineOpportunities().map((item) => item.unitId))].sort(), ["data", "security"]);

  resetDatabaseForTests();
  const { earnId, payload } = addReceipt();
  getDatabase().prepare("INSERT INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES ('receipt-classifications-v1',?,'conflicting fixture',2,?,?)")
    .run(`${earnId}:duplicate`, JSON.stringify({ ...payload, category: "owner_test", independentPayerConfirmed: false }), now.toISOString());
  run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader });
  assert.equal(run.status, "skipped");
  const conflicting = latestRevenuePipelineOpportunities().find((item) => item.unitId === "data")!;
  assert.equal(conflicting.status, "ineligible");
  assert.equal(conflicting.freshness, "conflicting");

  resetDatabaseForTests();
  addReceipt();
  getDatabase().prepare("UPDATE units SET status='paused' WHERE id='data'").run();
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, artifact: fakeArtifact(writes) });
  assert.equal(run.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "data")?.status, "ineligible");
  assert.equal(writes.length, 0);
  getDatabase().prepare("UPDATE units SET status='active' WHERE id='data'").run();
});

test("active security authorization alone is insufficient without a current source-listed reward", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  db.prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-1','Fixture program','owner','[\"repo/project\"]','[]','[\"code-review\"]',5,'private disclosure','exact authorization fixture',?,'active')").run(new Date(now.getTime() + 7 * 86_400_000).toISOString());
  const run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader });
  assert.equal(run.status, "skipped");
  const security = latestRevenuePipelineOpportunities(db).find((item) => item.unitId === "security")!;
  assert.equal(security.status, "insufficient_data");
  assert.equal(security.evidence.find((item) => item.label === "Authorized scopes")?.freshness, "fresh");
  assert.equal(security.evidence.find((item) => item.label === "Source-listed reward")?.freshness, "missing");
  assert.match(security.statusReason, /public listing feed is unavailable/);
  assert.doesNotMatch(JSON.stringify((await import("../src/control/overview.js")).workspaceOverview({ remote: true }).revenuePipeline), /exact authorization fixture|repo\/project|scope-1/);
});

test("TaskBounty lead becomes eligible only with current explicit terms and an exact unexpired read-only scope", async () => {
  resetDatabaseForTests();
  const db = getDatabase();
  const task = { id: "tb-42", title: "Smart contract security vulnerability report", url: "https://github.com/example/contracts/issues/42", status: "open" as const, securityRelevant: true, bountyCents: 12_500 };
  const bounty: BountyBoardObservation = { snapshotId: "bounty-fixture", sha256: "e".repeat(64), observedAt: now.toISOString(), source: "TaskBounty fixture API", sourceUrl: "https://www.task-bounty.com/api/v1/tasks", tasks: [task] };
  db.prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-1','TaskBounty','owner',?,?,?,5,'private disclosure','exact authorization fixture',?,'active')")
    .run(JSON.stringify([task.url]), "[]", JSON.stringify(["read-only-recon"]), new Date(now.getTime() + 7 * 86_400_000).toISOString());
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  const run = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => bounty, artifact: fakeArtifact(writes) });
  assert.equal(run.status, "completed");
  assert.equal(run.selectedOpportunityId?.split(":")[1], "security");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].unit, "security");
  assert.match(writes[0].content, /bounty_cents/);
  assert.match(writes[0].content, /https:\/\/www\.task-bounty\.com\/api\/v1\/tasks/);
  assert.match(writes[0].content, /https:\/\/github.com\/example\/contracts\/issues\/42/);
  assert.match(writes[0].content, /no target access|no target requests|do not access or test/i);
  assert.deepEqual(run.externalEffects, { messageSent: false, reportSubmitted: false, publicContentChanged: false, priceOrRouteChanged: false, spendOrSignature: false, tradeOrDeposit: false, accountingEntry: false });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number }).n, 0);

  resetDatabaseForTests();
  const noScope = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => bounty });
  assert.equal(noScope.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "security" && item.offerKey.startsWith("authorized-bounty-"))?.status, "ineligible");

  resetDatabaseForTests();
  getDatabase().prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-unknown','TaskBounty','owner',?,?,?,5,'private disclosure','fixture',?,'active')")
    .run(JSON.stringify([task.url]), "[]", JSON.stringify(["read-only-recon"]), new Date(now.getTime() + 7 * 86_400_000).toISOString());
  const unknownStatus: BountyBoardObservation = { ...bounty, tasks: [{ ...task, status: "unknown" }] };
  const unknownStatusWrites: Array<{ unit: string; kind: string; content: string }> = [];
  const unknownStatusRun = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => unknownStatus, artifact: fakeArtifact(unknownStatusWrites) });
  assert.equal(unknownStatusRun.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "security" && item.offerKey.startsWith("authorized-bounty-"))?.status, "ineligible");
  assert.equal(unknownStatusWrites.length, 0);

  resetDatabaseForTests();
  getDatabase().prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-allow','TaskBounty','owner',?,?,?,5,'private disclosure','fixture',?,'active'),('scope-deny','TaskBounty','owner','[]',?,'[]',5,'private disclosure','fixture',?,'active')")
    .run(JSON.stringify([task.url]), "[]", JSON.stringify(["read-only-recon"]), new Date(now.getTime() + 7 * 86_400_000).toISOString(), JSON.stringify([task.url]), new Date(now.getTime() + 7 * 86_400_000).toISOString());
  const conflictingScopeWrites: Array<{ unit: string; kind: string; content: string }> = [];
  const conflictingScopeRun = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => bounty, artifact: fakeArtifact(conflictingScopeWrites) });
  const conflicted = latestRevenuePipelineOpportunities().find((item) => item.unitId === "security" && item.offerKey.startsWith("authorized-bounty-"))!;
  assert.equal(conflictingScopeRun.status, "skipped");
  assert.equal(conflicted.status, "ineligible");
  assert.equal(conflicted.evidence.find((item) => item.label === "Authorized scopes")?.freshness, "conflicting");
  assert.equal(conflictingScopeWrites.length, 0);

  resetDatabaseForTests();
  const noPrice: BountyBoardObservation = { ...bounty, tasks: [{ ...task, bountyCents: null }] };
  getDatabase().prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-2','TaskBounty','owner',?,?,?,5,'private disclosure','exact authorization fixture',?,'active')")
    .run(JSON.stringify([task.url]), "[]", JSON.stringify(["read-only-recon"]), new Date(now.getTime() + 7 * 86_400_000).toISOString());
  const noPriceRun = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => noPrice });
  assert.equal(noPriceRun.status, "skipped");
  assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "security" && item.offerKey.startsWith("authorized-bounty-"))?.status, "insufficient_data");

  for (const invalidScope of [
    { inScope: "https://github.com/example/contracts/issues/41", outScope: "[]", methods: ["read-only-recon"], expiry: new Date(now.getTime() + 7 * 86_400_000) },
    { inScope: task.url, outScope: JSON.stringify([task.url]), methods: ["read-only-recon"], expiry: new Date(now.getTime() + 7 * 86_400_000) },
    { inScope: task.url, outScope: "[]", methods: ["code-review"], expiry: new Date(now.getTime() + 7 * 86_400_000) },
    { inScope: task.url, outScope: "[]", methods: ["read-only-recon"], expiry: new Date(now.getTime() - 1_000) },
  ]) {
    resetDatabaseForTests();
    getDatabase().prepare("INSERT INTO security_targets(id,program,owner,in_scope_json,out_scope_json,allowed_methods_json,rate_limit_per_minute,disclosure_channel,authorization_evidence,authorization_expires_at,status) VALUES ('scope-invalid','TaskBounty','owner',?,?,?,5,'private disclosure','exact authorization fixture',?,'active')")
      .run(JSON.stringify([invalidScope.inScope]), invalidScope.outScope, JSON.stringify(invalidScope.methods), invalidScope.expiry.toISOString());
    const writes: Array<{ unit: string; kind: string; content: string }> = [];
    const blocked = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader, bountyReader: async () => bounty, artifact: fakeArtifact(writes) });
    assert.equal(blocked.status, "skipped");
    assert.equal(latestRevenuePipelineOpportunities().find((item) => item.unitId === "security" && item.offerKey.startsWith("authorized-bounty-"))?.status, "ineligible");
    assert.equal(writes.length, 0);
  }
});

test("failed artifact creation and an interrupted reservation are never retried under the same key", async () => {
  resetDatabaseForTests();
  addReceipt();
  let reads = 0;
  const failed = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader: async () => { reads++; return freshMarket; }, artifact: (() => { throw new Error("fixture disk full"); }) as typeof import("../src/kernel/artifacts.js").createArtifact });
  assert.equal(failed.status, "failed");
  assert.match(failed.reason, /fixture disk full/);
  const replay = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader: async () => { reads++; return freshMarket; } });
  assert.equal(replay.id, failed.id);
  assert.equal(replay.status, "failed");
  assert.equal(reads, 1);

  resetDatabaseForTests();
  const reserved = { id: "reserved-run", runKey: `scheduled:${day}`, timezone: "Europe/Amsterdam", scheduledDay: day, status: "running", startedAt: now.toISOString(), completedAt: null, inputSha256: null, policyVerdict: "skip", reason: "Scan reserved; process interruption not reconciled; daily key will not be retried.", selectedOpportunityId: null, artifact: null, opportunityCount: 0, model: null, externalEffects: { messageSent: false, reportSubmitted: false, publicContentChanged: false, priceOrRouteChanged: false, spendOrSignature: false, tradeOrDeposit: false, accountingEntry: false } };
  getDatabase().prepare("INSERT INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES ('revenue-pipeline-runs-v1',?,'fixture',1,?,?)")
    .run(reserved.runKey, JSON.stringify(reserved), now.toISOString());
  let restartedReads = 0;
  const interrupted = await runRevenuePipeline(reserved.runKey, { now: nowFn, marketReader: async () => { restartedReads++; return freshMarket; } });
  assert.notEqual(interrupted.id, reserved.id);
  assert.equal(interrupted.status, "skipped");
  assert.equal(restartedReads, 1);
  assert.equal(listRevenuePipelineRuns().length, 1);
  const legacyOverview = (await import("../src/kernel/revenue-pipeline.js")).revenuePipelineOverview();
  assert.equal(legacyOverview.legacyV1.readOnly, true);
  assert.equal(legacyOverview.legacyV1.runs, 1);
});

test("database lock serializes scans and scheduler is default-off", async () => {
  resetDatabaseForTests();
  const lock = acquireJobLock("revenue-pipeline:daily", 60_000, "test-lock");
  const contention = await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader });
  assert.equal(contention.status, "skipped");
  assert.match(contention.reason, /held the database lock/);
  releaseJobLock(lock);
  assert.equal((await runRevenuePipeline(`scheduled:${day}`, { now: nowFn, marketReader })).id, contention.id);
  let calls = 0;
  const disabled = startRevenuePipelineScheduler({ run: async () => { calls++; throw new Error("must not run"); }, now: nowFn });
  assert.equal(disabled.enabled, false);
  disabled.stop();
  assert.equal(calls, 0);
});

test.after(() => closeDatabaseForTests());
