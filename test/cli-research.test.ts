import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDatabase, openDatabaseReadOnly } from "../src/kernel/database.js";
import { formatResearchRunReport, interpretEip1967AdminSlot, interpretEip1967Slots } from "../src/cli-research.js";

const now = "2026-09-20T12:00:00.000Z";
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

function makeFixture() {
  const root = path.join(tmpdir(), `bh-research-show-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  const dbFile = path.join(root, "holdco.sqlite");
  const artifactRoot = path.join(root, "artifacts");
  mkdirSync(artifactRoot);

  const runId = `research-${randomUUID()}`;
  const artifactId = `artifact-${randomUUID()}`;
  const snapshotId = "snapshot-crypto-show-fixture";
  const snapshotSha256 = "a".repeat(64);
  const source = "\u001b[31mFixture public market source\u0090\u202e";
  const document = {
    schemaVersion: "crypto-reference-v1",
    source,
    sourceUrl: "https://example.invalid/fixture",
    retrievedAt: now,
    upstreamTimestamp: null,
    freshness: { state: "fresh_at_retrieval", ageSeconds: 0, maxObservationAgeSeconds: 900, basis: "local retrieval time" },
    sourceSnapshotId: snapshotId,
    sourceSnapshotSha256: snapshotSha256,
    assets: [
      { id: "bitcoin", symbol: "BTC", state: "observed", usd: 100, change24hPct: null, change24hState: "not_provided" },
      { id: "ethereum", symbol: "ETH", state: "observed", usd: 200, change24hPct: 1.5, change24hState: "observed" },
      { id: "solana", symbol: "SOL", state: "missing", usd: null, change24hPct: null, change24hState: "not_provided" },
    ],
    priorObservation: { state: "unavailable", snapshotId: null, retrievedAt: null, ageSeconds: null, comparisons: [], label: "context only" },
    limitations: ["Context only; no execution."],
  };
  const content = JSON.stringify(document, null, 2);
  const artifactPath = path.join(artifactRoot, `${artifactId}.json`);
  writeFileSync(artifactPath, content, { flag: "wx" });
  const artifactHash = sha256(content);
  const inputSha256 = "b".repeat(64);
  const run = {
    id: runId,
    runKey: "fixture-research-show",
    policyVersion: "local-research-v2",
    policyVerdict: "allow_local_research",
    selectedActions: ["collect_crypto_reference"],
    tokenAddressSha256: null,
    inputSha256,
    status: "completed",
    startedAt: now,
    completedAt: now,
    lanes: [{
      lane: "crypto-intelligence",
      unitId: "data",
      status: "completed",
      verdict: "observed",
      reason: "fixture lane reason",
      source: "CoinGecko public simple-price endpoint",
      observedAt: now,
      sourceSnapshotId: snapshotId,
      sourceSnapshotSha256: snapshotSha256,
      observedCount: 2,
      missingCount: 1,
      findingCount: 0,
      artifact: { id: artifactId, kind: "crypto_reference_brief", sha256: artifactHash, createdAt: now },
    }],
    model: null,
    externalEffects: {
      publicReadRequests: 1,
      targetRequests: 0,
      walletSigning: false,
      tradeOrDeposit: false,
      messageOrSubmission: false,
      publicContentChanged: false,
      accountingEntry: false,
    },
    reason: "fixture run reason",
  };

  const db = openDatabase(dbFile, false);
  db.prepare(`INSERT INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json)
    VALUES (?, 'data', 'crypto_reference_brief', ?, ?, 'crypto-reference-v1', ?, 'active', ?)`)
    .run(artifactId, path.relative(process.cwd(), artifactPath), artifactHash, now,
      JSON.stringify({ runId, snapshotId, snapshotSha256 }));
  db.prepare(`INSERT INTO research_agent_runs(id, run_key, policy_version, input_sha256, status, started_at, completed_at, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(runId, run.runKey, run.policyVersion, run.inputSha256, run.status, run.startedAt, run.completedAt, JSON.stringify(run));
  db.close();

  return { root, dbFile, artifactRoot, artifactPath, artifactId, runId, content, run };
}

function runResearchCli(dbFile: string, artifactRoot: string, args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/cli-research.ts", ...args], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: dbFile, HOLDCO_ARTIFACT_DIR: artifactRoot },
    encoding: "utf8",
  });
}

function convertFixtureToBaseTokenProfile(fixture: ReturnType<typeof makeFixture>, schemaVersion: string, receiptSchemaVersion?: string) {
  const implementation = { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } };
  const beaconAddress = "0x4444444444444444444444444444444444444444";
  const beacon = { status: "known", value: { slotValue: `0x${"0".repeat(24)}${beaconAddress.slice(2)}`, address: beaconAddress } };
  const adminAddress = `0x${"5".repeat(40)}`;
  const admin = { status: "known", value: { slotValue: `0x${"0".repeat(24)}${adminAddress.slice(2)}`, address: adminAddress } };
  const document = {
    ...(schemaVersion !== "base-token-profile-v1" ? { schemaVersion } : {}),
    runId: fixture.runId,
    sourceSnapshotId: fixture.run.lanes[0]!.sourceSnapshotId,
    sourceSnapshotSha256: fixture.run.lanes[0]!.sourceSnapshotSha256,
    chainId: 8453,
    address: "0x1111111111111111111111111111111111111111",
    observedAt: now,
    block: { number: 123, hash: `0x${"1".repeat(64)}`, timestamp: now },
    runtimeCode: { byteLength: 4, sha256: "c".repeat(64) },
    name: { status: "known", value: "Fixture Token" },
    symbol: { status: "known", value: "FIX" },
    decimals: { status: "known", value: 18 },
    totalSupplyAtomic: { status: "known", value: "1000" },
    owner: { status: "unknown", reason: "unsupported_or_empty" },
    eip1967Implementation: implementation,
    ...(schemaVersion !== "base-token-profile-v1" ? { eip1967Beacon: beacon } : {}),
    ...(schemaVersion === "base-token-profile-v3" ? { eip1967Admin: admin } : {}),
    limitations: ["Raw storage observations only."],
  };
  const content = JSON.stringify(document, null, 2);
  writeFileSync(fixture.artifactPath, content);
  const artifactHash = sha256(content);
  const baseLane = {
    ...fixture.run.lanes[0]!,
    lane: "base-token-profile",
    observedCount: schemaVersion === "base-token-profile-v3" ? 9 : schemaVersion === "base-token-profile-v2" ? 8 : 7,
    missingCount: 1,
    artifact: {
      ...fixture.run.lanes[0]!.artifact!,
      kind: "base_token_profile",
      sha256: artifactHash,
      ...(receiptSchemaVersion ? { schemaVersion: receiptSchemaVersion } : {}),
    },
  };
  const baseRun = {
    ...fixture.run,
    selectedActions: ["profile_base_token"],
    tokenAddressSha256: "d".repeat(64),
    lanes: [baseLane],
    externalEffects: { ...fixture.run.externalEffects, publicReadRequests: 12 },
  };
  const db = openDatabase(fixture.dbFile, false);
  try {
    db.prepare(`UPDATE artifacts SET kind='base_token_profile', sha256=?, schema_version=? WHERE id=?`)
      .run(artifactHash, schemaVersion, fixture.artifactId);
    db.prepare("UPDATE research_agent_runs SET payload_json=? WHERE id=?").run(JSON.stringify(baseRun), fixture.runId);
  } finally { db.close(); }
}

function convertFixtureToPumpFunMintProfile(
  fixture: ReturnType<typeof makeFixture>,
  complete = false,
  curveStatus = "observed",
  completeObserved = true,
) {
  const mint = "So11111111111111111111111111111111111111112";
  const sourceLane = fixture.run.lanes[0]!;
  const document = {
    schemaVersion: "pumpfun-mint-profile-v1",
    runId: fixture.runId,
    sourceSnapshotId: sourceLane.sourceSnapshotId,
    sourceSnapshotSha256: sourceLane.sourceSnapshotSha256,
    chain: "solana-mainnet",
    source: "Solana mainnet JSON-RPC getMultipleAccounts",
    sourceUrl: "https://api.mainnet.solana.com",
    commitment: "finalized",
    observedAt: now,
    contextSlot: 123456,
    mint,
    pumpProgramId: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
    bondingCurveAddress: "Vote111111111111111111111111111111111111111",
    pumpStatus: complete ? "confirmed_complete_curve" : "confirmed_open_curve",
    mintAccount: {
      status: "observed", ownerProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", tokenProgram: "spl-token", dataLength: 82, sha256: "c".repeat(64),
      fields: { initialized: { status: "observed", value: true }, decimals: { status: "observed", value: 6 }, supplyAtomic: { status: "observed", value: "123456" }, mintAuthority: { status: "observed", value: null }, freezeAuthority: { status: "observed", value: null } },
      extensions: "none", reason: null,
    },
    bondingCurve: {
      status: curveStatus, ownerProgram: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", dataLength: 125, sha256: "d".repeat(64),
      complete: { status: completeObserved ? "observed" : "unknown", value: complete }, quoteMint: { status: "observed", value: null },
      reservesAtomic: complete ? null : { status: "observed", value: { virtualToken: "1", virtualQuote: "2", realToken: "3", realQuote: "4", tokenSupply: "5" } },
      reason: complete ? "Migration was not checked." : "Raw reserves only.",
    },
    decoder: { version: "pump-bonding-curve-stable-prefix-v1", officialIdlAccountDiscriminator: "17b7f83760d8ac60", officialProgramDocumentation: "https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md", limitations: ["trailing fields unknown"] },
    limitations: ["Descriptive evidence only.", "\u001b[31m\u202e hostile display string should be escaped."],
  };
  const content = JSON.stringify(document, null, 2);
  writeFileSync(fixture.artifactPath, content);
  const artifactHash = sha256(content);
  const pumpLane = {
    ...fixture.run.lanes[0]!,
    lane: "pump-fun-mint-profile",
    observedCount: 9,
    missingCount: 0,
    artifact: { ...fixture.run.lanes[0]!.artifact!, kind: "pump_fun_mint_profile", schemaVersion: "pumpfun-mint-profile-v1", sha256: artifactHash },
  };
  const pumpRun = {
    ...fixture.run,
    policyVersion: "local-research-v3",
    selectedActions: ["profile_pump_fun_mint"],
    pumpMintSha256: sha256(mint),
    lanes: [pumpLane],
  };
  const db = openDatabase(fixture.dbFile, false);
  try {
    db.prepare("UPDATE artifacts SET kind='pump_fun_mint_profile', schema_version='pumpfun-mint-profile-v1', sha256=? WHERE id=?")
      .run(artifactHash, fixture.artifactId);
    db.prepare("UPDATE research_agent_runs SET policy_version='local-research-v3', payload_json=? WHERE id=?")
      .run(JSON.stringify(pumpRun), fixture.runId);
  } finally { db.close(); }
  return { content, mint };
}

test("EIP-1967 interpretation requires an empty implementation slot before recognizing a beacon candidate", () => {
  const empty = { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } };
  const beaconAddress = "0x4444444444444444444444444444444444444444";
  const beacon = { status: "known", value: { slotValue: `0x${"0".repeat(24)}${beaconAddress.slice(2)}`, address: beaconAddress } };
  const implementationAddress = "0x3333333333333333333333333333333333333333";
  const implementation = { status: "known", value: { slotValue: `0x${"0".repeat(24)}${implementationAddress.slice(2)}`, address: implementationAddress } };

  assert.match(interpretEip1967Slots(empty, beacon), /beacon candidate/);
  assert.match(interpretEip1967Slots(implementation, beacon), /ambiguous or nonstandard/);
  assert.match(interpretEip1967Slots({ status: "unknown", reason: "rpc_error" }, beacon), /incomplete or invalid/);
  assert.match(interpretEip1967Slots(empty, empty), /not proof/);
  const malformedBeacon = { status: "known", value: { slotValue: `0x1${"0".repeat(23)}${beaconAddress.slice(2)}`, address: beaconAddress } };
  assert.match(interpretEip1967Slots(empty, malformedBeacon), /incomplete or invalid/);
  assert.match(interpretEip1967AdminSlot(beacon), /does not show that the contract uses it/);
  assert.match(interpretEip1967AdminSlot(empty), /does not establish that the contract is non-upgradeable/);
  assert.match(interpretEip1967AdminSlot(null), /no upgrade authority is inferred/);
});

test("research show verifies new v3, prior v2 and legacy v1 Base profile receipts", () => {
  for (const [schemaVersion, receiptSchemaVersion] of [["base-token-profile-v3", "base-token-profile-v3"], ["base-token-profile-v2", "base-token-profile-v2"], ["base-token-profile-v1", undefined]] as const) {
    const fixture = makeFixture();
    try {
      convertFixtureToBaseTokenProfile(fixture, schemaVersion, receiptSchemaVersion);
      const result = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as any;
      assert.equal(report.lanes[0].artifact.schemaVersion, schemaVersion);
      if (schemaVersion !== "base-token-profile-v1") {
        assert.equal(report.lanes[0].evidence.fields.eip1967Beacon.address, "0x4444444444444444444444444444444444444444");
        assert.match(report.lanes[0].evidence.proxySlotInterpretation, /beacon candidate/);
        assert.match(report.lanes[0].evidence.proxySlotInterpretation, /was not queried/);
        if (schemaVersion === "base-token-profile-v3") {
          assert.equal(report.lanes[0].evidence.fields.eip1967Admin.address, `0x${"5".repeat(40)}`);
          assert.match(report.lanes[0].evidence.adminSlotInterpretation, /does not show that the contract uses it/);
        }
      } else {
        assert.deepEqual(report.lanes[0].evidence.fields.eip1967Beacon, { status: "unknown", reason: null });
        assert.match(report.lanes[0].evidence.proxySlotInterpretation, /incomplete or invalid/);
        assert.deepEqual(report.lanes[0].evidence.fields.eip1967Admin, { status: "unknown", reason: null });
      }
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }
});

test("research show verifies and safely curates an exact Pump.fun mint artifact", () => {
  for (const scenario of [
    { complete: false, curveStatus: "observed", completeObserved: true, expectReserves: true },
    { complete: true, curveStatus: "observed", completeObserved: true, expectReserves: false },
    { complete: false, curveStatus: "unrecognized", completeObserved: true, expectReserves: false },
    { complete: false, curveStatus: "observed", completeObserved: false, expectReserves: false },
  ]) {
    const fixture = makeFixture();
    try {
      const pump = convertFixtureToPumpFunMintProfile(fixture, scenario.complete, scenario.curveStatus, scenario.completeObserved);
      const before = sha256(readFileSync(fixture.dbFile));
      const result = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as any;
      assert.deepEqual(report.run.selectedActions, ["profile_pump_fun_mint"]);
      assert.equal(report.lanes[0].artifact.schemaVersion, "pumpfun-mint-profile-v1");
      assert.equal(report.lanes[0].evidence.pumpStatus, scenario.complete ? "confirmed_complete_curve" : "confirmed_open_curve");
      assert.equal(report.lanes[0].evidence.contextSlot, 123456);
      assert.equal(report.lanes[0].evidence.mint, pump.mint);
      assert.equal(report.lanes[0].evidence.bondingCurve.reservesAtomic !== null, scenario.expectReserves);
      assert.equal(report.lanes[0].evidence.bondingCurve.status, scenario.curveStatus);
      assert.equal(report.lanes[0].evidence.decoder.version, "pump-bonding-curve-stable-prefix-v1");
      assert.equal(report.lanes[0].evidence.interpretation.includes("not a safety assessment"), true);
      assert.equal(result.stdout.includes("\u001b"), false);
      assert.equal(result.stdout.includes("\u202e"), false);
      assert.equal(result.stdout.includes(fixture.artifactPath), false);
      assert.equal(sha256(readFileSync(fixture.dbFile)), before, "show remains read-only");
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }
});

test("research show verifies and renders a bounded artifact report through a truly read-only database", () => {
  const fixture = makeFixture();
  try {
    const before = sha256(readFileSync(fixture.dbFile));
    const result = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout) as any;
    assert.equal(report.schemaVersion, "research-agent-report-v1");
    assert.equal(report.run.id, fixture.runId);
    assert.equal(report.run.modelUsed, false);
    assert.deepEqual(report.run.selectedActions, ["collect_crypto_reference"]);
    assert.deepEqual(report.boundaries, {
      targetRequests: 0,
      walletSigning: false,
      tradeOrDeposit: false,
      messageOrSubmission: false,
      publicContentChanged: false,
      accountingEntry: false,
    });
    assert.equal(report.lanes[0].artifact.verification, "verified");
    assert.equal(report.lanes[0].evidence.assets[0].usd, 100);
    assert.equal(report.lanes[0].evidence.assets[2].state, "missing");
    assert.equal(report.lanes[0].evidence.interpretation, "Descriptive reference data only; not a trading signal or return forecast.");
    assert.match(result.stdout, /\\\\u\{1b\}\[31mFixture public market source/);
    assert.match(result.stdout, /\\\\u\{90\}\\\\u\{202e\}/);
    assert.equal(result.stdout.includes("\u001b"), false, "terminal control bytes must be JSON escaped");
    assert.equal(result.stdout.includes("\u0090"), false, "C1 controls must be escaped");
    assert.equal(result.stdout.includes("\u202e"), false, "bidi formatting controls must be escaped");
    assert.equal(result.stdout.includes(fixture.artifactPath), false, "local absolute paths are not disclosed in the report");
    assert.equal(sha256(readFileSync(fixture.dbFile)), before, "show must not write or migrate the database");

    const listed = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["list"]);
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, new RegExp(fixture.runId));
    assert.equal(sha256(readFileSync(fixture.dbFile)), before, "list must not write or migrate the database");

    const readonly = openDatabaseReadOnly(fixture.dbFile);
    try {
      assert.equal((readonly.pragma("query_only") as Array<{ query_only: number }>)[0]?.query_only, 1);
      const totalChangesBefore = readonly.pragma("total_changes", { simple: true });
      const localReport = JSON.parse(formatResearchRunReport(readonly, fixture.runId, undefined, { artifactRoot: fixture.artifactRoot })) as any;
      assert.equal(localReport.lanes[0].artifact.verification, "verified");
      assert.equal(readonly.pragma("total_changes", { simple: true }), totalChangesBefore, "report rendering must issue no SQL writes");
      assert.throws(() => readonly.prepare("INSERT INTO settings(key, value) VALUES ('show-test', 'no')").run());
    } finally { readonly.close(); }
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("research show fails closed on artifact tampering, unknown runs, and malformed lane pairings", () => {
  const fixture = makeFixture();
  try {
    writeFileSync(fixture.artifactPath, `${fixture.content} `);
    const tampered = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /could not be verified/);
    assert.equal(tampered.stderr.includes(fixture.artifactPath), false);

    const unknown = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", `research-${randomUUID()}`]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /run was not found/);

    const db = openDatabase(fixture.dbFile, false);
    try {
      const wrongKind = { ...fixture.run, lanes: fixture.run.lanes.map((lane) => ({ ...lane, artifact: lane.artifact && { ...lane.artifact, kind: "local_security_review" } })) };
      db.prepare("UPDATE research_agent_runs SET payload_json=? WHERE id=?").run(JSON.stringify(wrongKind), fixture.runId);
    } finally { db.close(); }
    const wrongPair = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
    assert.equal(wrongPair.status, 1);
    assert.match(wrongPair.stderr, /stored research-agent run is invalid/);

    const dbReceipt = openDatabase(fixture.dbFile, false);
    try {
      const malformedReceipt = { ...fixture.run, lanes: fixture.run.lanes.map((lane) => ({ ...lane, artifact: lane.artifact && { ...lane.artifact, sha256: "bad" } })) };
      dbReceipt.prepare("UPDATE research_agent_runs SET payload_json=? WHERE id=?").run(JSON.stringify(malformedReceipt), fixture.runId);
    } finally { dbReceipt.close(); }
    const badReceipt = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
    assert.equal(badReceipt.status, 1);
    assert.match(badReceipt.stderr, /stored research-agent run is invalid/);

    const db2 = openDatabase(fixture.dbFile, false);
    try {
      const broken = { ...fixture.run, lanes: fixture.run.lanes.map((lane) => ({ ...lane, unitId: "security" })) };
      db2.prepare("UPDATE research_agent_runs SET payload_json=? WHERE id=?").run(JSON.stringify(broken), fixture.runId);
    } finally { db2.close(); }
    const malformed = runResearchCli(fixture.dbFile, fixture.artifactRoot, ["show", fixture.runId]);
    assert.equal(malformed.status, 1);
    assert.match(malformed.stderr, /stored research-agent run is invalid/);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("research list is also read-only and show requires exactly one run id", () => {
  const root = path.join(tmpdir(), `bh-research-cli-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  const dbFile = path.join(root, "missing.sqlite");
  const artifactRoot = path.join(root, "artifacts");
  try {
    for (const args of [["show"], ["show", "one", "two"], ["other"], ["once", "--pump-mint", "not-an-address"]]) {
      const invalid = runResearchCli(dbFile, artifactRoot, args);
      assert.equal(invalid.status, 1);
      if (args.includes("--pump-mint")) assert.match(invalid.stderr, /--pump-mint requires one non-zero 32-byte Solana address/);
      assert.equal(existsSync(dbFile), false, "invalid read commands must not create a database");
    }

    const listed = runResearchCli(dbFile, artifactRoot, ["list"]);
    assert.equal(listed.status, 1, "list must require an already-existing initialized database");
    assert.equal(existsSync(dbFile), false, "read-only list must not bootstrap a database");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
