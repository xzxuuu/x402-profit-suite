import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { createArtifact } from "./artifacts.js";
import { getDatabase, withWriteTransaction } from "./database.js";
import { withJobLock } from "./locks.js";
import { getUnitState } from "./unit-state.js";
import { safeErrorMessage } from "./log-safe.js";
import type { UnitId } from "./types.js";
import { cryptoReferenceBrief, type CryptoReferenceBrief } from "../research/crypto-reference.js";
import { reviewCurrentRepositorySource, type LocalSecurityReview } from "../research/local-security-review.js";
import { baseTokenProfileRpc, profileBaseErc20, type BaseReadMethod, type BaseTokenProfile } from "../research/base-token-profile.js";
import { profilePumpFunMint, type PumpFunMintProfile, type SolanaReadMethod } from "../research/pump-fun-mint-profile.js";
import { putSourceSnapshot } from "./snapshots.js";

const POLICY_VERSION = "local-research-v3" as const;
const LOCK_NAME = "research-agent:once";

export type ResearchPolicyVersion = "local-research-v2" | typeof POLICY_VERSION;
export type ResearchLane = "crypto-intelligence" | "base-token-profile" | "pump-fun-mint-profile" | "authorized-security";
export type ResearchAction = "collect_crypto_reference" | "profile_base_token" | "profile_pump_fun_mint" | "review_local_source";
export type ResearchStatus = "running" | "completed" | "skipped" | "failed";

export interface ResearchArtifactReceipt {
  id: string;
  kind: string;
  /** Optional for compatibility with receipts written before schema versions were recorded. */
  schemaVersion?: string;
  sha256: string;
  createdAt: string;
}

export interface ResearchLaneResult {
  lane: ResearchLane;
  unitId: Extract<UnitId, "data" | "security">;
  status: Exclude<ResearchStatus, "running">;
  verdict: "observed" | "insufficient_data" | "blocked";
  reason: string;
  source: string | null;
  observedAt: string | null;
  sourceSnapshotId: string | null;
  sourceSnapshotSha256: string | null;
  observedCount: number;
  missingCount: number;
  findingCount: number;
  artifact: ResearchArtifactReceipt | null;
}

export interface ResearchAgentRun {
  id: string;
  runKey: string;
  policyVersion: ResearchPolicyVersion;
  policyVerdict: "allow_local_research" | "skip";
  selectedActions: ResearchAction[];
  /** Digest of the one optional owner-supplied Base address; the address itself is never stored. */
  tokenAddressSha256: string | null;
  /** Digest of the optional owner-supplied Solana mint; the mint itself is not stored in the run record. */
  pumpMintSha256?: string | null;
  inputSha256: string | null;
  status: ResearchStatus;
  startedAt: string;
  completedAt: string | null;
  lanes: ResearchLaneResult[];
  model: null;
  externalEffects: {
    publicReadRequests: number;
    targetRequests: 0;
    walletSigning: false;
    tradeOrDeposit: false;
    messageOrSubmission: false;
    publicContentChanged: false;
    accountingEntry: false;
  };
  reason: string;
}

export interface ResearchAgentDependencies {
  now?: () => Date;
  crypto?: () => Promise<CryptoReferenceBrief>;
  tokenAddress?: string;
  tokenProfile?: (address: string, onRpcRequest: (method: BaseReadMethod) => void) => Promise<BaseTokenProfile>;
  pumpMint?: string;
  pumpProfile?: (mint: string, onRpcRequest: (method: SolanaReadMethod) => void) => Promise<PumpFunMintProfile>;
  security?: () => LocalSecurityReview;
  artifact?: typeof createArtifact;
}

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function clockNow(now: (() => Date) | undefined, label: string): Date {
  const value = (now ?? (() => new Date()))();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error(`${label} is invalid`);
  return value;
}

const LANE_DEFINITIONS = {
  "crypto-intelligence": { unitId: "data", artifactKind: "crypto_reference_brief" },
  "base-token-profile": { unitId: "data", artifactKind: "base_token_profile" },
  "pump-fun-mint-profile": { unitId: "data", artifactKind: "pump_fun_mint_profile" },
  "authorized-security": { unitId: "security", artifactKind: "local_security_review" },
} as const;
const LEGACY_ACTIONS = ["collect_crypto_reference", "profile_base_token", "review_local_source"] as const;
const ACTIONS = [...LEGACY_ACTIONS, "profile_pump_fun_mint"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validArtifactSchema(lane: ResearchLane, value: unknown): boolean {
  if (value === undefined) return true;
  if (lane === "crypto-intelligence") return value === "crypto-reference-v1";
  if (lane === "base-token-profile") return value === "base-token-profile-v1" || value === "base-token-profile-v2" || value === "base-token-profile-v3";
  if (lane === "pump-fun-mint-profile") return value === "pumpfun-mint-profile-v1";
  return value === "local-security-review-v1";
}

function validateLane(value: unknown): value is ResearchLaneResult {
  if (!isRecord(value) || !Object.hasOwn(LANE_DEFINITIONS, String(value.lane))) return false;
  const lane = value.lane as ResearchLane;
  const definition = LANE_DEFINITIONS[lane];
  if (value.unitId !== definition.unitId || !["completed", "skipped", "failed"].includes(String(value.status)) ||
    !["observed", "insufficient_data", "blocked"].includes(String(value.verdict)) ||
    typeof value.reason !== "string" || value.reason.length > 1000 ||
    !(value.source === null || (typeof value.source === "string" && value.source.length <= 300)) ||
    !(value.observedAt === null || validTimestamp(value.observedAt)) ||
    !(value.sourceSnapshotId === null || (typeof value.sourceSnapshotId === "string" && value.sourceSnapshotId.length > 0 && value.sourceSnapshotId.length <= 200)) ||
    !(value.sourceSnapshotSha256 === null || (typeof value.sourceSnapshotSha256 === "string" && /^[a-f0-9]{64}$/.test(value.sourceSnapshotSha256))) ||
    !validCount(value.observedCount) || !validCount(value.missingCount) || !validCount(value.findingCount)) return false;

  const hasSnapshotId = value.sourceSnapshotId !== null;
  const hasSnapshotHash = value.sourceSnapshotSha256 !== null;
  if (hasSnapshotId !== hasSnapshotHash) return false;

  if (value.artifact === null) return value.status !== "completed";
  if (!isRecord(value.artifact)) return false;
  const expectedKind = definition.artifactKind;
  return value.status === "completed" && hasSnapshotId &&
    value.artifact.kind === expectedKind &&
    validArtifactSchema(lane, value.artifact.schemaVersion) &&
    typeof value.artifact.id === "string" && /^artifact-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.artifact.id) &&
    typeof value.artifact.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.artifact.sha256) &&
    validTimestamp(value.artifact.createdAt);
}

function parseRun(value: string): ResearchAgentRun {
  const run = JSON.parse(value) as ResearchAgentRun;
  const legacyPolicy = isRecord(run) && run.policyVersion === "local-research-v2";
  const allowedActions: readonly string[] = legacyPolicy ? LEGACY_ACTIONS : ACTIONS;
  if (!isRecord(run) || (run.policyVersion !== POLICY_VERSION && !legacyPolicy) || typeof run.id !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(run.id) ||
    typeof run.runKey !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(run.runKey) ||
    !Array.isArray(run.lanes) || run.lanes.length > (legacyPolicy ? 3 : 4) || !run.lanes.every(validateLane) || (legacyPolicy && run.lanes.some((lane) => lane.lane === "pump-fun-mint-profile")) || new Set(run.lanes.map((lane) => lane.lane)).size !== run.lanes.length ||
    !Array.isArray(run.selectedActions) || run.selectedActions.some((action) => typeof action !== "string" || !allowedActions.includes(action)) || new Set(run.selectedActions).size !== run.selectedActions.length ||
    !(run.tokenAddressSha256 === null || (typeof run.tokenAddressSha256 === "string" && /^[a-f0-9]{64}$/.test(run.tokenAddressSha256))) ||
    !(legacyPolicy ? run.pumpMintSha256 === undefined : run.pumpMintSha256 === null || (typeof run.pumpMintSha256 === "string" && /^[a-f0-9]{64}$/.test(run.pumpMintSha256))) ||
    !(run.inputSha256 === null || (typeof run.inputSha256 === "string" && /^[a-f0-9]{64}$/.test(run.inputSha256))) ||
    !["allow_local_research", "skip"].includes(String(run.policyVerdict)) || !["running", "completed", "skipped", "failed"].includes(String(run.status)) ||
    !validTimestamp(run.startedAt) || !(run.completedAt === null || validTimestamp(run.completedAt)) ||
    (run.status === "running" ? run.completedAt !== null : run.completedAt === null) ||
    !(run.model === null) || !isRecord(run.externalEffects) || !validCount(run.externalEffects.publicReadRequests) || run.externalEffects.targetRequests !== 0 ||
    run.externalEffects.walletSigning !== false || run.externalEffects.tradeOrDeposit !== false || run.externalEffects.messageOrSubmission !== false ||
    run.externalEffects.publicContentChanged !== false || run.externalEffects.accountingEntry !== false ||
    typeof run.reason !== "string" || run.reason.length > 1000 ||
    (run.policyVerdict === "skip" && run.selectedActions.length !== 0) ||
    (run.policyVerdict === "allow_local_research" && run.selectedActions.length === 0)) {
    throw new Error("stored research-agent run is invalid");
  }
  return run;
}

function storeRun(db: Database.Database, run: ResearchAgentRun): void {
  db.prepare("UPDATE research_agent_runs SET policy_version=?, input_sha256=?, status=?, started_at=?, completed_at=?, payload_json=? WHERE run_key=?")
    .run(run.policyVersion, run.inputSha256, run.status, run.startedAt, run.completedAt, JSON.stringify(run), run.runKey);
}

interface ResearchAgentRunRow {
  id: string;
  run_key: string;
  policy_version: string;
  input_sha256: string | null;
  status: ResearchStatus;
  started_at: string;
  completed_at: string | null;
  payload_json: string;
}

function parseRunRow(row: ResearchAgentRunRow): ResearchAgentRun {
  const run = parseRun(row.payload_json);
  if (run.id !== row.id || run.runKey !== row.run_key || run.policyVersion !== row.policy_version ||
    run.inputSha256 !== row.input_sha256 || run.status !== row.status || run.startedAt !== row.started_at ||
    run.completedAt !== row.completed_at) {
    throw new Error("stored research-agent run columns do not match its payload");
  }
  return run;
}

/** Exact primary-key lookup. Indexed columns must agree with the audited payload. */
export function getResearchAgentRun(id: string, db: Database.Database = getDatabase()): ResearchAgentRun | undefined {
  if (typeof id !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(id)) throw new Error("research-agent run id is invalid");
  const row = db.prepare("SELECT id, run_key, policy_version, input_sha256, status, started_at, completed_at, payload_json FROM research_agent_runs WHERE id=?")
    .get(id) as ResearchAgentRunRow | undefined;
  return row ? parseRunRow(row) : undefined;
}

export function listResearchAgentRuns(db: Database.Database = getDatabase(), limit = 20): ResearchAgentRun[] {
  const bounded = Math.max(1, Math.min(20, Math.trunc(limit)));
  const rows = db.prepare("SELECT id, run_key, policy_version, input_sha256, status, started_at, completed_at, payload_json FROM research_agent_runs ORDER BY started_at DESC, id DESC LIMIT ?")
    .all(bounded) as ResearchAgentRunRow[];
  return rows.map(parseRunRow);
}

function unitActive(unitId: Extract<UnitId, "data" | "security">): boolean {
  return getUnitState(unitId).status === "active";
}

function skippedLane(lane: ResearchLane, unitId: Extract<UnitId, "data" | "security">, reason: string): ResearchLaneResult {
  return { lane, unitId, status: "skipped", verdict: "blocked", reason, source: null, observedAt: null, sourceSnapshotId: null, sourceSnapshotSha256: null, observedCount: 0, missingCount: 0, findingCount: 0, artifact: null };
}

/**
 * One deterministic, owner-started research pass. It may read one fixed public
 * market reference endpoint and the local checkout's `src/` tree, then write
 * at most one local artifact per active lane. It has no target-action or
 * financial connector and never invokes a model.
 */
export async function runResearchAgent(runKey: string, deps: ResearchAgentDependencies = {}): Promise<ResearchAgentRun> {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(runKey)) throw new Error("research-agent idempotency key is invalid");
  const tokenAddress = deps.tokenAddress?.toLowerCase();
  if (tokenAddress !== undefined && (!/^0x[0-9a-f]{40}$/.test(tokenAddress) || /^0x0{40}$/.test(tokenAddress))) {
    throw new Error("Base token profile requires one non-zero 20-byte contract address");
  }
  const pumpMint = deps.pumpMint;
  if (pumpMint !== undefined) {
    // Reuse the package's base58 validator/encoder without accepting caller-controlled RPC input.
    try {
      const { address, getAddressEncoder } = await import("@solana/kit");
      const normalized = address(pumpMint);
      if (getAddressEncoder().encode(normalized).byteLength !== 32 || getAddressEncoder().encode(normalized).every((byte) => byte === 0)) throw new Error();
    } catch {
      throw new Error("Pump mint must be one non-zero 32-byte Solana address");
    }
  }
  return withJobLock(LOCK_NAME, async () => {
    const db = getDatabase();
    const prior = db.prepare("SELECT payload_json FROM research_agent_runs WHERE run_key=?").get(runKey) as { payload_json: string } | undefined;
    if (prior) {
      const previous = parseRun(prior.payload_json);
      if (previous.tokenAddressSha256 !== (tokenAddress ? sha256(tokenAddress) : null) ||
        (previous.pumpMintSha256 ?? null) !== (pumpMint ? sha256(pumpMint) : null)) {
        throw new Error("research-agent idempotency key was already used with different inputs; choose a new --key");
      }
      // A process may have stopped after reserving the idempotency key. Never
      // repeat its external read or local artifact work; close it as interrupted.
      if (previous.status === "running") {
        const completedAt = clockNow(deps.now, "research-agent recovery time").toISOString();
        previous.status = "failed";
        previous.completedAt = completedAt;
        previous.reason = "The prior process stopped before completion; the idempotency key is closed without retrying side effects.";
        withWriteTransaction((tx) => {
          storeRun(tx, previous);
          tx.prepare("INSERT OR IGNORE INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?, 'kernel', 'agent', 'research_agent_interrupted', ?, 'failed', ?, '[]', ?)")
            .run(`event-${previous.id}-interrupted`, `research-agent:${runKey}:interrupted`, JSON.stringify({ runId: previous.id, policyVersion: POLICY_VERSION }), completedAt);
        });
      }
      return previous;
    }

    const started = clockNow(deps.now, "research-agent start time");
    const id = `research-${randomUUID()}`;
    const selectedActions: ResearchAction[] = [
      ...(unitActive("data") ? ["collect_crypto_reference" as const] : []),
      ...(tokenAddress && unitActive("data") ? ["profile_base_token" as const] : []),
      ...(pumpMint && unitActive("data") ? ["profile_pump_fun_mint" as const] : []),
      ...(unitActive("security") ? ["review_local_source" as const] : []),
    ];
    const run: ResearchAgentRun = {
      id, runKey, policyVersion: POLICY_VERSION,
      policyVerdict: selectedActions.length ? "allow_local_research" : "skip", selectedActions,
      tokenAddressSha256: tokenAddress ? sha256(tokenAddress) : null,
      pumpMintSha256: pumpMint ? sha256(pumpMint) : null,
      inputSha256: null, status: "running",
      startedAt: started.toISOString(), completedAt: null, lanes: [], model: null,
      externalEffects: { publicReadRequests: 0, targetRequests: 0, walletSigning: false, tradeOrDeposit: false, messageOrSubmission: false, publicContentChanged: false, accountingEntry: false },
      reason: "One local research pass; deterministic policy selected only fixed, owner-supplied eligible lanes.",
    };
    withWriteTransaction((tx) => {
      tx.prepare("INSERT INTO research_agent_runs(id,run_key,policy_version,input_sha256,status,started_at,completed_at,payload_json) VALUES (?,?,?,?,?,?,?,?)")
        .run(run.id, runKey, run.policyVersion, run.inputSha256, run.status, run.startedAt, run.completedAt, JSON.stringify(run));
      tx.prepare("INSERT INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?, 'kernel', 'agent', 'research_agent_started', ?, 'started', ?, '[]', ?)")
        .run(`event-${id}-started`, `research-agent:${runKey}:started`, JSON.stringify({ runId: id, policyVersion: POLICY_VERSION, policyVerdict: run.policyVerdict, selectedActions: run.selectedActions }), started.toISOString());
    });

    const inputRefs: Array<{ lane: ResearchLane; snapshotId: string; sha256: string }> = [];
    const artifactWriter = deps.artifact ?? createArtifact;
    const addLane = (lane: ResearchLane, result: ResearchLaneResult) => {
      run.lanes.push(result);
      if (result.sourceSnapshotId && result.sourceSnapshotSha256) inputRefs.push({ lane, snapshotId: result.sourceSnapshotId, sha256: result.sourceSnapshotSha256 });
      withWriteTransaction((tx) => storeRun(tx, run));
    };
    const recordPublicReadRequest = () => {
      // Persist the attempted read before it leaves this process. If the
      // process is interrupted while awaiting a public response, recovery
      // must not report zero reads for a request that may already have landed.
      run.externalEffects.publicReadRequests += 1;
      withWriteTransaction((tx) => storeRun(tx, run));
    };

    if (!unitActive("data")) {
      addLane("crypto-intelligence", skippedLane("crypto-intelligence", "data", `Crypto Intelligence is ${getUnitState("data").status}.`));
    } else {
      try {
        const trackedFetch: typeof fetch = async (input, init) => {
          recordPublicReadRequest();
          return globalThis.fetch(input, init);
        };
        const brief = await (deps.crypto ?? (() => cryptoReferenceBrief({ now: deps.now, fetch: trackedFetch })))();
        if (!unitActive("data")) {
          addLane("crypto-intelligence", skippedLane("crypto-intelligence", "data", `Crypto Intelligence became ${getUnitState("data").status} during collection; no artifact was created.`));
        } else {
          const artifact = artifactWriter("data", "crypto_reference_brief", JSON.stringify(brief, null, 2), brief.schemaVersion, { runId: id, snapshotId: brief.sourceSnapshotId, snapshotSha256: brief.sourceSnapshotSha256 });
          const observedCount = brief.assets.filter((asset) => asset.state === "observed").length;
          const missingCount = brief.assets.length - observedCount;
          addLane("crypto-intelligence", {
            lane: "crypto-intelligence", unitId: "data", status: "completed",
            verdict: observedCount ? "observed" : "insufficient_data",
            reason: observedCount ? "Fixed BTC/ETH/SOL reference observations recorded; comparison is contextual only." : "No valid asset quotes were returned; missing data remains unknown.",
            source: brief.source, observedAt: brief.retrievedAt,
            sourceSnapshotId: brief.sourceSnapshotId, sourceSnapshotSha256: brief.sourceSnapshotSha256,
            observedCount, missingCount, findingCount: 0,
            artifact: { id: artifact.id, kind: artifact.kind, sha256: artifact.sha256, createdAt: artifact.createdAt },
          });
        }
      } catch (error) {
        addLane("crypto-intelligence", { ...skippedLane("crypto-intelligence", "data", safeErrorMessage(error)), status: "failed", verdict: "insufficient_data" });
      }
    }

    if (tokenAddress) {
      if (!unitActive("data")) {
        addLane("base-token-profile", skippedLane("base-token-profile", "data", `Crypto Intelligence is ${getUnitState("data").status}; the supplied Base token was not queried.`));
      } else {
        try {
          const onRpcRequest = (_method: BaseReadMethod) => { recordPublicReadRequest(); };
          const profile = await (deps.tokenProfile ?? ((address, onRequest) => profileBaseErc20(address, {
            rpc: (method, params) => {
              onRequest(method);
              return baseTokenProfileRpc(method, params);
            },
            now: deps.now,
          })))(tokenAddress, onRpcRequest);
          if (!unitActive("data")) {
            addLane("base-token-profile", skippedLane("base-token-profile", "data", `Crypto Intelligence became ${getUnitState("data").status} during the pinned-block reads; no artifact was created.`));
          } else {
            const profileSchemaVersion = "base-token-profile-v3";
            const snapshot = putSourceSnapshot("crypto:base-token-profile", profile as unknown as Record<string, unknown>, profileSchemaVersion);
            const artifact = artifactWriter("data", "base_token_profile", JSON.stringify({ ...profile, schemaVersion: profileSchemaVersion, sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256, runId: id }, null, 2), profileSchemaVersion, { runId: id, snapshotId: snapshot.id, snapshotSha256: snapshot.sha256 });
            const optionalFields = [profile.name, profile.symbol, profile.decimals, profile.totalSupplyAtomic, profile.owner, profile.eip1967Implementation, profile.eip1967Beacon, profile.eip1967Admin];
            const knownFields = optionalFields.filter((field) => field.status === "known").length;
            addLane("base-token-profile", {
              lane: "base-token-profile", unitId: "data", status: "completed", verdict: "observed",
              reason: "One exact Base contract was profiled at a hash-checked pinned block; this is descriptive evidence, not an audit or safety verdict.",
              source: "Base mainnet JSON-RPC", observedAt: profile.observedAt,
              sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256,
              observedCount: 2 + knownFields, missingCount: optionalFields.length - knownFields, findingCount: 0,
              artifact: { id: artifact.id, kind: artifact.kind, schemaVersion: profileSchemaVersion, sha256: artifact.sha256, createdAt: artifact.createdAt },
            });
          }
        } catch (error) {
          addLane("base-token-profile", { ...skippedLane("base-token-profile", "data", safeErrorMessage(error)), status: "failed", verdict: "insufficient_data" });
        }
      }
    }

    if (pumpMint) {
      if (!unitActive("data")) {
        addLane("pump-fun-mint-profile", skippedLane("pump-fun-mint-profile", "data", `Crypto Intelligence is ${getUnitState("data").status}; the supplied Solana mint was not queried.`));
      } else {
        try {
          const onRpcRequest = (_method: SolanaReadMethod) => { recordPublicReadRequest(); };
          const profile = await (deps.pumpProfile ?? ((mint, onRequest) => profilePumpFunMint(mint, {
            now: deps.now,
            rpc: async (method, params) => {
              onRequest(method);
              const { pumpFunMintProfileRpc } = await import("../research/pump-fun-mint-profile.js");
              return pumpFunMintProfileRpc(method, params);
            },
          })))(pumpMint, onRpcRequest);
          if (!unitActive("data")) {
            addLane("pump-fun-mint-profile", skippedLane("pump-fun-mint-profile", "data", `Crypto Intelligence became ${getUnitState("data").status} during the finalized reads; no artifact was created.`));
          } else {
            const profileSchemaVersion = "pumpfun-mint-profile-v1";
            const snapshot = putSourceSnapshot("crypto:pumpfun-mint-profile", profile as unknown as Record<string, unknown>, profileSchemaVersion);
            const artifact = artifactWriter("data", "pump_fun_mint_profile", JSON.stringify({ ...profile, sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256, runId: id }, null, 2), profileSchemaVersion, { runId: id, snapshotId: snapshot.id, snapshotSha256: snapshot.sha256 });
            const knownMintFields = Object.values(profile.mintAccount.fields).filter((field) => field.status === "observed").length;
            const knownCurveFields = [profile.bondingCurve.complete, profile.bondingCurve.quoteMint].filter((field) => field.status === "observed").length;
            addLane("pump-fun-mint-profile", {
              lane: "pump-fun-mint-profile", unitId: "data", status: "completed",
              verdict: profile.pumpStatus === "not_confirmed" ? "insufficient_data" : "observed",
              reason: profile.pumpStatus === "not_confirmed" ? "The exact mint and derived address were observed, but Pump.fun curve provenance could not be confirmed." : "One exact mint and derived Pump curve were read together at a finalized Solana context slot; descriptive evidence only.",
              source: "Solana mainnet JSON-RPC · finalized context",
              observedAt: profile.observedAt,
              sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256,
              observedCount: knownMintFields + knownCurveFields + (profile.mintAccount.status === "observed" ? 1 : 0) + (profile.bondingCurve.status === "observed" ? 1 : 0),
              missingCount: 7 - knownMintFields - knownCurveFields + (profile.mintAccount.status !== "observed" ? 1 : 0) + (profile.bondingCurve.status !== "observed" ? 1 : 0),
              findingCount: 0,
              artifact: { id: artifact.id, kind: artifact.kind, schemaVersion: profileSchemaVersion, sha256: artifact.sha256, createdAt: artifact.createdAt },
            });
          }
        } catch (error) {
          addLane("pump-fun-mint-profile", { ...skippedLane("pump-fun-mint-profile", "data", safeErrorMessage(error)), status: "failed", verdict: "insufficient_data" });
        }
      }
    }

    if (!unitActive("security")) {
      addLane("authorized-security", skippedLane("authorized-security", "security", `Authorized Security is ${getUnitState("security").status}.`));
    } else {
      try {
        const review = (deps.security ?? reviewCurrentRepositorySource)();
        const snapshot = putSourceSnapshot("security:local-checkout-src", review as unknown as Record<string, unknown>, review.schemaVersion);
        if (!unitActive("security")) {
          addLane("authorized-security", skippedLane("authorized-security", "security", `Authorized Security became ${getUnitState("security").status} during review; no artifact was created.`));
        } else {
          const artifact = artifactWriter("security", "local_security_review", JSON.stringify({ ...review, sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256, runId: id }, null, 2), review.schemaVersion, { runId: id, snapshotId: snapshot.id, snapshotSha256: snapshot.sha256 });
          addLane("authorized-security", {
            lane: "authorized-security", unitId: "security", status: "completed", verdict: "observed",
            reason: "Deterministic TypeScript source heuristics completed. Findings are leads, not proof of exploitability or an audit.",
            source: "Local TypeScript source tree", observedAt: clockNow(deps.now, "research-agent security observation time").toISOString(),
            sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256,
            observedCount: review.filesAnalyzed, missingCount: 0, findingCount: review.findings.length,
            artifact: { id: artifact.id, kind: artifact.kind, sha256: artifact.sha256, createdAt: artifact.createdAt },
          });
        }
      } catch (error) {
        addLane("authorized-security", { ...skippedLane("authorized-security", "security", safeErrorMessage(error)), status: "failed", verdict: "insufficient_data" });
      }
    }

    run.inputSha256 = sha256(JSON.stringify({
      policyVersion: POLICY_VERSION,
      startedAt: run.startedAt,
      policyVerdict: run.policyVerdict,
      selectedActions: run.selectedActions,
      tokenAddressSha256: run.tokenAddressSha256,
      pumpMintSha256: run.pumpMintSha256 ?? null,
      refs: inputRefs,
      laneDecisions: run.lanes.map(({ lane, status, verdict, sourceSnapshotId, sourceSnapshotSha256 }) => ({ lane, status, verdict, sourceSnapshotId, sourceSnapshotSha256 })),
    }));
    run.completedAt = clockNow(deps.now, "research-agent completion time").toISOString();
    if (run.lanes.length === 0 || run.lanes.every((lane) => lane.status === "skipped")) {
      run.status = "skipped";
      run.reason = "No active focused unit was eligible for local research.";
    } else if (run.lanes.some((lane) => lane.status === "failed")) {
      run.status = "failed";
      run.reason = "At least one focused lane failed; inspect its bounded local run record.";
    } else {
      run.status = "completed";
      run.reason = "Focused research completed with source-bound local artifacts only.";
    }

    withWriteTransaction((tx) => {
      storeRun(tx, run);
      tx.prepare("INSERT INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?, 'kernel', 'agent', 'research_agent_completed', ?, ?, ?, ?, ?)")
        .run(`event-${id}-completed`, `research-agent:${runKey}:completed`, run.status === "failed" ? "failed" : "completed", JSON.stringify({ runId: id, status: run.status, policyVerdict: run.policyVerdict, selectedActions: run.selectedActions, inputSha256: run.inputSha256, lanes: run.lanes.map(({ lane, status, verdict }) => ({ lane, status, verdict })) }), JSON.stringify(run.lanes.flatMap((lane) => lane.artifact ? [lane.artifact.id] : [])), run.completedAt);
    });
    return run;
  }, 15 * 60_000);
}
