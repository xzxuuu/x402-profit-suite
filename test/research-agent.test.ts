import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Artifact } from "../src/kernel/types.js";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { getResearchAgentRun, listResearchAgentRuns, runResearchAgent, type ResearchAgentDependencies } from "../src/kernel/research-agent.js";
import { getUnitState, setUnitStatus } from "../src/kernel/unit-state.js";
import { workspaceOverview } from "../src/control/overview.js";
import type { CryptoReferenceBrief } from "../src/research/crypto-reference.js";
import type { BaseReadMethod, BaseTokenProfile } from "../src/research/base-token-profile.js";
import type { PumpFunMintProfile } from "../src/research/pump-fun-mint-profile.js";
import type { LocalSecurityReview } from "../src/research/local-security-review.js";

const observedAt = "2026-09-20T12:00:00.000Z";
const tokenAddress = "0x1111111111111111111111111111111111111111";
const pumpMint = "So11111111111111111111111111111111111111112";

const referenceBrief = {
  schemaVersion: "crypto-reference-v1",
  source: "CoinGecko public simple-price endpoint",
  sourceUrl: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin%2Cethereum%2Csolana&vs_currencies=usd&include_24hr_change=true",
  retrievedAt: observedAt,
  upstreamTimestamp: null,
  freshness: { state: "fresh_at_retrieval", ageSeconds: 0, maxObservationAgeSeconds: 900, basis: "local retrieval time" },
  sourceSnapshotId: "snapshot-crypto",
  sourceSnapshotSha256: "a".repeat(64),
  assets: [
    { id: "bitcoin", symbol: "BTC", state: "observed", usd: 100, change24hPct: null, change24hState: "not_provided", note: "observed" },
    { id: "ethereum", symbol: "ETH", state: "observed", usd: 20, change24hPct: 1, change24hState: "observed", note: "observed" },
    { id: "solana", symbol: "SOL", state: "missing", usd: null, change24hPct: null, change24hState: "not_provided", note: "missing" },
  ],
  priorObservation: { state: "unavailable", snapshotId: null, retrievedAt: null, ageSeconds: null, comparisons: [], label: "context only" },
  limitations: ["fixture"],
} as unknown as CryptoReferenceBrief;

const tokenProfile = {
  chainId: 8453,
  address: tokenAddress,
  observedAt,
  block: { number: 123, hash: `0x${"1".repeat(64)}`, timestamp: observedAt },
  runtimeCode: { byteLength: 42, sha256: "b".repeat(64) },
  name: { status: "known", value: "Fixture Token" },
  symbol: { status: "known", value: "FIX" },
  decimals: { status: "known", value: 18 },
  totalSupplyAtomic: { status: "known", value: "1000000" },
  owner: { status: "unknown", reason: "unsupported_or_empty" },
  eip1967Implementation: { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } },
  eip1967Beacon: { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } },
  eip1967Admin: { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } },
  limitations: ["fixture"],
} as BaseTokenProfile;

const pumpMintProfile: PumpFunMintProfile = {
  schemaVersion: "pumpfun-mint-profile-v1", chain: "solana-mainnet",
  source: "Solana mainnet JSON-RPC getMultipleAccounts", sourceUrl: "https://api.mainnet.solana.com",
  commitment: "finalized", observedAt, contextSlot: 123456, mint: pumpMint,
  pumpProgramId: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", bondingCurveAddress: "11111111111111111111111111111111",
  pumpStatus: "confirmed_open_curve",
  mintAccount: { status: "observed", ownerProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", tokenProgram: "spl-token", dataLength: 82, sha256: "1".repeat(64), fields: {
    initialized: { status: "observed", value: true }, decimals: { status: "observed", value: 6 }, supplyAtomic: { status: "observed", value: "1000000" },
    mintAuthority: { status: "observed", value: null }, freezeAuthority: { status: "observed", value: null },
  }, extensions: "none", reason: null },
  bondingCurve: { status: "observed", ownerProgram: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", dataLength: 125, sha256: "2".repeat(64),
    complete: { status: "observed", value: false }, quoteMint: { status: "observed", value: null },
    reservesAtomic: { status: "observed", value: { virtualToken: "1000", virtualQuote: "2000", realToken: "3000", realQuote: "4000", tokenSupply: "5000000" } }, reason: "raw reserves" },
  decoder: { version: "pump-bonding-curve-stable-prefix-v1", officialIdlAccountDiscriminator: "17b7f83760d8ac60", officialProgramDocumentation: "https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md", limitations: [] },
  limitations: ["Fixture only."],
};

const localReview: LocalSecurityReview = {
  schemaVersion: "local-security-review-v1",
  scope: "supplied-local-typescript",
  filesAnalyzed: 3,
  totalBytes: 512,
  findings: [],
  limitations: ["heuristic only"],
};

function makeArtifactWriter(writes: Array<{ unit: string; kind: string; content: string }>, fail = false): typeof import("../src/kernel/artifacts.js").createArtifact {
  return ((unitId: string, kind: string, content: string, schemaVersion: string, metadata: Record<string, unknown>) => {
    writes.push({ unit: unitId, kind, content });
    if (fail) throw new Error("fixture artifact failure");
    return {
      id: `artifact-${randomUUID()}`, unitId, kind, path: "private/local/path.json", sha256: "c".repeat(64),
      schemaVersion, createdAt: observedAt, retention: "active", metadata,
    } as Artifact;
  }) as typeof import("../src/kernel/artifacts.js").createArtifact;
}

function baseDependencies(overrides: Partial<ResearchAgentDependencies> = {}) {
  const writes: Array<{ unit: string; kind: string; content: string }> = [];
  let cryptoReads = 0;
  let securityReads = 0;
  let profileReads = 0;
  const deps: ResearchAgentDependencies = {
    now: () => new Date(observedAt),
    crypto: async () => { cryptoReads++; return referenceBrief; },
    tokenAddress,
    tokenProfile: async (address, onRpcRequest) => {
      assert.equal(address, tokenAddress);
      profileReads++;
      onRpcRequest("eth_chainId");
      onRpcRequest("eth_getCode");
      return tokenProfile;
    },
    security: () => { securityReads++; return localReview; },
    artifact: makeArtifactWriter(writes),
    ...overrides,
  };
  return { deps, writes, counts: () => ({ cryptoReads, securityReads, profileReads }) };
}

function activateFocusedUnits() {
  for (const unit of ["data", "security"] as const) {
    if (getUnitState(unit).status !== "active") setUnitStatus(unit, "active", "fixture enables the focused research lane");
  }
}

test("one-shot research records three bounded lanes, hashes evidence, and is idempotent", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const db = getDatabase();
  const { deps, writes, counts } = baseDependencies();
  const before = {
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
    proposals: db.prepare("SELECT COUNT(*) AS n FROM proposals").get(),
  };

  const run = await runResearchAgent("fixture-run-1", deps);
  assert.equal(run.status, "completed");
  assert.equal(run.model, null);
  assert.equal(run.policyVerdict, "allow_local_research");
  assert.deepEqual(run.selectedActions, ["collect_crypto_reference", "profile_base_token", "review_local_source"]);
  assert.equal(run.tokenAddressSha256, createHash("sha256").update(tokenAddress).digest("hex"));
  assert.match(run.inputSha256 ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(run.lanes.map((lane) => lane.lane), ["crypto-intelligence", "base-token-profile", "authorized-security"]);
  assert.equal(run.lanes[0]?.verdict, "observed");
  assert.equal(run.lanes[0]?.missingCount, 1);
  assert.equal(run.lanes[1]?.observedCount, 9);
  assert.equal(run.lanes[1]?.missingCount, 1);
  assert.equal(run.lanes[1]?.artifact?.schemaVersion, "base-token-profile-v3");
  assert.equal(run.lanes[2]?.findingCount, 0);
  assert.equal(run.externalEffects.publicReadRequests, 2);
  assert.equal(run.externalEffects.targetRequests, 0);
  assert.equal(run.externalEffects.walletSigning, false);
  assert.equal(run.externalEffects.tradeOrDeposit, false);
  assert.equal(run.externalEffects.messageOrSubmission, false);
  assert.equal(run.externalEffects.publicContentChanged, false);
  assert.equal(run.externalEffects.accountingEntry, false);
  assert.deepEqual(writes.map((item) => item.kind), ["crypto_reference_brief", "base_token_profile", "local_security_review"]);
  assert.ok(writes.every((item) => item.content.length < 512 * 1024));
  assert.deepEqual(await runResearchAgent("fixture-run-1", deps), run);
  assert.equal(writes.length, 3);
  assert.deepEqual(counts(), { cryptoReads: 1, securityReads: 1, profileReads: 1 });
  assert.equal(listResearchAgentRuns(db)[0]?.runKey, "fixture-run-1");
  assert.equal(JSON.stringify(listResearchAgentRuns(db)).includes("private/local/path"), false);
  const totalChangesBeforeOverview = db.prepare("SELECT total_changes() AS n").get();
  const overview = workspaceOverview({ remote: true });
  assert.equal(overview.researchAgentRuns.length, 1);
  assert.deepEqual(Object.keys(overview.researchAgentRuns[0]!).sort(), ["status", "policyVersion", "policyVerdict", "selectedActions", "inputSha256", "startedAt", "completedAt", "externalEffects", "lanes"].sort());
  assert.equal(overview.researchAgentRuns[0]?.lanes.length, 3);
  assert.equal(overview.researchAgentRuns[0]?.lanes[1]?.sourceSnapshotSha256, run.lanes[1]?.sourceSnapshotSha256);
  assert.equal(overview.researchAgentRuns[0]?.lanes[1]?.artifact?.kind, "base_token_profile");
  assert.equal(JSON.stringify(overview.researchAgentRuns).includes("private/local/path"), false);
  assert.equal(JSON.stringify(overview.researchAgentRuns).includes("fixture-run-1"), false);
  assert.equal(JSON.stringify(overview.researchAgentRuns).includes("local_checkout"), false);
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), totalChangesBeforeOverview);
  assert.deepEqual({
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
    proposals: db.prepare("SELECT COUNT(*) AS n FROM proposals").get(),
  }, before);
});

test("paused or archived units block their lane before collection and artifact creation", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  setUnitStatus("data", "paused", "fixture pause");
  setUnitStatus("security", "archived", "fixture archive");
  const { deps, writes, counts } = baseDependencies({ pumpMint, pumpProfile: async () => { throw new Error("paused lane must not query Solana"); } });
  const run = await runResearchAgent("fixture-run-paused", deps);
  assert.equal(run.status, "skipped");
  assert.equal(run.policyVerdict, "skip");
  assert.deepEqual(run.selectedActions, []);
  assert.deepEqual(run.lanes.map((lane) => lane.status), ["skipped", "skipped", "skipped", "skipped"]);
  assert.equal(run.externalEffects.publicReadRequests, 0);
  assert.equal(writes.length, 0);
  assert.deepEqual(counts(), { cryptoReads: 0, securityReads: 0, profileReads: 0 });
});

test("Base token profiling is never selected without one owner-supplied address", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps, writes, counts } = baseDependencies({ tokenAddress: undefined });
  const run = await runResearchAgent("fixture-no-token-input", deps);
  assert.equal(run.policyVerdict, "allow_local_research");
  assert.deepEqual(run.selectedActions, ["collect_crypto_reference", "review_local_source"]);
  assert.deepEqual(run.lanes.map((lane) => lane.lane), ["crypto-intelligence", "authorized-security"]);
  assert.deepEqual(counts(), { cryptoReads: 1, securityReads: 1, profileReads: 0 });
  assert.deepEqual(writes.map((item) => item.kind), ["crypto_reference_brief", "local_security_review"]);
});

test("Pump.fun profile is one exact owner-supplied read, locally receipted, and idempotent", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps, writes } = baseDependencies({ tokenAddress: undefined, pumpMint });
  let reads = 0;
  deps.pumpProfile = async (mint, onRpcRequest) => {
    assert.equal(mint, pumpMint);
    reads++;
    onRpcRequest("getMultipleAccounts");
    return pumpMintProfile;
  };
  const db = getDatabase();
  const before = {
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
  };

  const run = await runResearchAgent("fixture-pump-mint", deps);
  assert.equal(run.status, "completed");
  assert.equal(run.policyVersion, "local-research-v3");
  assert.deepEqual(run.selectedActions, ["collect_crypto_reference", "profile_pump_fun_mint", "review_local_source"]);
  assert.equal(run.pumpMintSha256, createHash("sha256").update(pumpMint).digest("hex"));
  assert.equal(JSON.stringify(run).includes(pumpMint), false, "raw mint must not appear in the run record");
  const lane = run.lanes.find((item) => item.lane === "pump-fun-mint-profile");
  assert.equal(lane?.verdict, "observed");
  assert.equal(lane?.artifact?.kind, "pump_fun_mint_profile");
  assert.equal(lane?.artifact?.schemaVersion, "pumpfun-mint-profile-v1");
  assert.equal(run.externalEffects.publicReadRequests, 1);
  assert.equal(run.externalEffects.targetRequests, 0);
  assert.equal(run.externalEffects.walletSigning, false);
  assert.equal(run.externalEffects.tradeOrDeposit, false);
  assert.equal(run.externalEffects.publicContentChanged, false);
  assert.equal(run.externalEffects.accountingEntry, false);
  assert.deepEqual(writes.map((item) => item.kind), ["crypto_reference_brief", "pump_fun_mint_profile", "local_security_review"]);
  assert.deepEqual({
    trades: db.prepare("SELECT COUNT(*) AS n FROM trades").get(),
    spends: db.prepare("SELECT COUNT(*) AS n FROM spends").get(),
    earns: db.prepare("SELECT COUNT(*) AS n FROM earns").get(),
    journal: db.prepare("SELECT COUNT(*) AS n FROM journal_lines").get(),
  }, before);

  const duplicate = await runResearchAgent("fixture-pump-mint", { ...deps, pumpProfile: async () => { throw new Error("duplicate must not call RPC"); } });
  assert.deepEqual(duplicate, run);
  assert.equal(reads, 1);
});

test("public RPC request attempts are durably recorded before waiting for the response", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps } = baseDependencies({ tokenAddress: undefined, pumpMint });
  deps.pumpProfile = async (_mint, onRpcRequest) => {
    onRpcRequest("getMultipleAccounts");
    const stored = getDatabase().prepare("SELECT payload_json FROM research_agent_runs WHERE run_key=?").get("fixture-pump-interrupted") as { payload_json: string };
    const inFlightRun = JSON.parse(stored.payload_json) as { externalEffects: { publicReadRequests: number } };
    assert.equal(inFlightRun.externalEffects.publicReadRequests, 1, "attempt must be committed before the injected RPC waits or fails");
    throw new Error("fixture response timeout after request attempt");
  };

  const run = await runResearchAgent("fixture-pump-interrupted", deps);
  assert.equal(run.status, "failed");
  assert.equal(run.externalEffects.publicReadRequests, 1);
  assert.equal(getResearchAgentRun(run.id)?.externalEffects.publicReadRequests, 1);
});

test("Pump input rejects mismatched idempotency keys instead of returning another mint's run", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps } = baseDependencies({ tokenAddress: undefined, pumpMint, pumpProfile: async () => pumpMintProfile });
  await runResearchAgent("fixture-pump-idempotency", deps);
  const otherMint = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  await assert.rejects(runResearchAgent("fixture-pump-idempotency", { ...deps, pumpMint: otherMint }), /different inputs.*new --key/);
});

test("input snapshot hash commits to the supplied address without storing it in the run record", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const alternateAddress = "0x2222222222222222222222222222222222222222";
  const execute = (runKey: string, address: string) => runResearchAgent(runKey, baseDependencies({
    tokenAddress: address,
    tokenProfile: async (requestedAddress, onRpcRequest) => {
      assert.equal(requestedAddress, address);
      onRpcRequest("eth_chainId");
      onRpcRequest("eth_getCode");
      return { ...tokenProfile, address: requestedAddress };
    },
  }).deps);

  const first = await execute("fixture-token-hash-first", tokenAddress);
  const sameInputs = await execute("fixture-token-hash-repeat", tokenAddress);
  const differentAddress = await execute("fixture-token-hash-different", alternateAddress);

  assert.equal(first.inputSha256, sameInputs.inputSha256);
  assert.notEqual(first.inputSha256, differentAddress.inputSha256);
  assert.notEqual(first.tokenAddressSha256, differentAddress.tokenAddressSha256);
  assert.equal(JSON.stringify(first).includes(tokenAddress), false);
  assert.equal(JSON.stringify(listResearchAgentRuns()).includes(tokenAddress), false);
});

test("missing market observations stay insufficient and artifact failures are closed without retry", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps, counts } = baseDependencies();
  let missingReads = 0;
  deps.crypto = async () => {
    missingReads++;
    return { ...referenceBrief, assets: referenceBrief.assets.map((asset) => ({ ...asset, state: "missing" as const, usd: null })) };
  };
  const failedWrites: Array<{ unit: string; kind: string; content: string }> = [];
  deps.artifact = makeArtifactWriter(failedWrites, true);
  const failed = await runResearchAgent("fixture-run-artifact-failure", deps);
  assert.equal(failed.status, "failed");
  assert.equal(failed.lanes[0]?.verdict, "insufficient_data");
  assert.equal(failed.lanes.every((lane) => lane.status === "failed"), true);
  assert.equal(failedWrites.length, 3);
  assert.equal(missingReads, 1);
  assert.deepEqual(counts(), { cryptoReads: 0, securityReads: 1, profileReads: 1 });
  assert.deepEqual(await runResearchAgent("fixture-run-artifact-failure", deps), failed);
  assert.equal(missingReads, 1);
  assert.deepEqual(counts(), { cryptoReads: 0, securityReads: 1, profileReads: 1 });
});

test("an interrupted idempotency key is audited and never replays collectors", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const db = getDatabase();
  const interrupted = {
    id: "research-interrupted-fixture", runKey: "fixture-run-interrupted", policyVersion: "local-research-v2", policyVerdict: "allow_local_research", selectedActions: ["collect_crypto_reference"], tokenAddressSha256: createHash("sha256").update(tokenAddress).digest("hex"), inputSha256: null,
    status: "running", startedAt: observedAt, completedAt: null, lanes: [], model: null,
    externalEffects: { publicReadRequests: 0, targetRequests: 0, walletSigning: false, tradeOrDeposit: false, messageOrSubmission: false, publicContentChanged: false, accountingEntry: false },
    reason: "started",
  };
  db.prepare("INSERT INTO research_agent_runs(id,run_key,policy_version,input_sha256,status,started_at,completed_at,payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(interrupted.id, interrupted.runKey, interrupted.policyVersion, interrupted.inputSha256, interrupted.status, interrupted.startedAt, interrupted.completedAt, JSON.stringify(interrupted));
  const { deps, writes, counts } = baseDependencies();
  const run = await runResearchAgent(interrupted.runKey, deps);
  assert.equal(run.status, "failed");
  assert.equal(run.reason.includes("without retrying side effects"), true);
  assert.equal(run.tokenAddressSha256, createHash("sha256").update(tokenAddress).digest("hex"));
  assert.equal(run.completedAt, observedAt);
  assert.equal(writes.length, 0);
  assert.deepEqual(counts(), { cryptoReads: 0, securityReads: 0, profileReads: 0 });
  assert.equal((db.prepare("SELECT action FROM events WHERE id=?").get(`event-${interrupted.id}-interrupted`) as { action: string }).action, "research_agent_interrupted");
});

test("invalid idempotency keys are rejected", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  await assert.rejects(runResearchAgent("bad key"), /idempotency key is invalid/);
  let called = false;
  await assert.rejects(runResearchAgent("invalid-contract", { tokenAddress: "https://attacker.example", tokenProfile: async () => { called = true; return tokenProfile; } }), /non-zero 20-byte contract address/);
  assert.equal(called, false);
});

test("token profile callback records exactly the pinned-profile RPC attempts", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const { deps } = baseDependencies({ tokenProfile: async (_address, onRpcRequest) => {
    for (const method of ["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber"] as BaseReadMethod[]) onRpcRequest(method);
    return tokenProfile;
  } });
  const run = await runResearchAgent("fixture-rpc-count", deps);
  assert.equal(run.externalEffects.publicReadRequests, 3);
  assert.equal(run.lanes.find((lane) => lane.lane === "base-token-profile")?.verdict, "observed");
});

test("direct research run lookup is exact and rejects indexed columns that disagree with payload", async () => {
  resetDatabaseForTests();
  activateFocusedUnits();
  const db = getDatabase();
  const run = await runResearchAgent("fixture-index-consistency", baseDependencies({ tokenAddress: undefined }).deps);
  assert.deepEqual(getResearchAgentRun(run.id, db), run);
  assert.equal(getResearchAgentRun("research-not-present", db), undefined);
  assert.throws(() => getResearchAgentRun("bad/run-id", db), /run id is invalid/);

  db.prepare("UPDATE research_agent_runs SET status='failed' WHERE id=?").run(run.id);
  assert.throws(() => getResearchAgentRun(run.id, db), /columns do not match its payload/);
});

test.after(() => closeDatabaseForTests());
