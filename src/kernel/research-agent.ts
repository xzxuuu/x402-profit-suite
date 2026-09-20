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
import { putSourceSnapshot } from "./snapshots.js";

const POLICY_VERSION = "local-research-v2";
const LOCK_NAME = "research-agent:once";

export type ResearchLane = "crypto-intelligence" | "base-token-profile" | "authorized-security";
export type ResearchAction = "collect_crypto_reference" | "profile_base_token" | "review_local_source";
export type ResearchStatus = "running" | "completed" | "skipped" | "failed";

export interface ResearchArtifactReceipt {
  id: string;
  kind: string;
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
  policyVersion: typeof POLICY_VERSION;
  policyVerdict: "allow_local_research" | "skip";
  selectedActions: ResearchAction[];
  /** Digest of the one optional owner-supplied Base address; the address itself is never stored. */
  tokenAddressSha256: string | null;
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
  security?: () => LocalSecurityReview;
  artifact?: typeof createArtifact;
}

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function clockNow(now: (() => Date) | undefined, label: string): Date {
  const value = (now ?? (() => new Date()))();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error(`${label} is invalid`);
  return value;
}

function parseRun(value: string): ResearchAgentRun {
  const run = JSON.parse(value) as ResearchAgentRun;
  if (!run || typeof run !== "object" || run.policyVersion !== POLICY_VERSION || !Array.isArray(run.lanes) ||
    !Array.isArray(run.selectedActions) || run.selectedActions.some((action) => !["collect_crypto_reference", "profile_base_token", "review_local_source"].includes(action)) ||
    !(run.tokenAddressSha256 === null || (typeof run.tokenAddressSha256 === "string" && /^[a-f0-9]{64}$/.test(run.tokenAddressSha256))) ||
    !["allow_local_research", "skip"].includes(run.policyVerdict) || !["running", "completed", "skipped", "failed"].includes(run.status)) {
    throw new Error("stored research-agent run is invalid");
  }
  return run;
}

function storeRun(db: Database.Database, run: ResearchAgentRun): void {
  db.prepare("UPDATE research_agent_runs SET policy_version=?, input_sha256=?, status=?, started_at=?, completed_at=?, payload_json=? WHERE run_key=?")
    .run(run.policyVersion, run.inputSha256, run.status, run.startedAt, run.completedAt, JSON.stringify(run), run.runKey);
}

export function listResearchAgentRuns(db: Database.Database = getDatabase(), limit = 20): ResearchAgentRun[] {
  const bounded = Math.max(1, Math.min(20, Math.trunc(limit)));
  const rows = db.prepare("SELECT payload_json FROM research_agent_runs ORDER BY started_at DESC, id DESC LIMIT ?")
    .all(bounded) as { payload_json: string }[];
  return rows.map((row) => parseRun(row.payload_json));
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
  return withJobLock(LOCK_NAME, async () => {
    const db = getDatabase();
    const prior = db.prepare("SELECT payload_json FROM research_agent_runs WHERE run_key=?").get(runKey) as { payload_json: string } | undefined;
    if (prior) {
      const previous = parseRun(prior.payload_json);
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
      ...(unitActive("security") ? ["review_local_source" as const] : []),
    ];
    const run: ResearchAgentRun = {
      id, runKey, policyVersion: POLICY_VERSION,
      policyVerdict: selectedActions.length ? "allow_local_research" : "skip", selectedActions,
      tokenAddressSha256: tokenAddress ? sha256(tokenAddress) : null,
      inputSha256: null, status: "running",
      startedAt: started.toISOString(), completedAt: null, lanes: [], model: null,
      externalEffects: { publicReadRequests: 0, targetRequests: 0, walletSigning: false, tradeOrDeposit: false, messageOrSubmission: false, publicContentChanged: false, accountingEntry: false },
      reason: "One local research pass; deterministic policy selected both fixed lanes.",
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

    if (!unitActive("data")) {
      addLane("crypto-intelligence", skippedLane("crypto-intelligence", "data", `Crypto Intelligence is ${getUnitState("data").status}.`));
    } else {
      try {
        const trackedFetch: typeof fetch = async (input, init) => {
          run.externalEffects.publicReadRequests += 1;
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
          const onRpcRequest = (_method: BaseReadMethod) => { run.externalEffects.publicReadRequests += 1; };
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
            const snapshot = putSourceSnapshot("crypto:base-token-profile", profile as unknown as Record<string, unknown>, "base-token-profile-v1");
            const artifact = artifactWriter("data", "base_token_profile", JSON.stringify({ ...profile, sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256, runId: id }, null, 2), "base-token-profile-v1", { runId: id, snapshotId: snapshot.id, snapshotSha256: snapshot.sha256 });
            const optionalFields = [profile.name, profile.symbol, profile.decimals, profile.totalSupplyAtomic, profile.owner, profile.eip1967Implementation];
            const knownFields = optionalFields.filter((field) => field.status === "known").length;
            addLane("base-token-profile", {
              lane: "base-token-profile", unitId: "data", status: "completed", verdict: "observed",
              reason: "One exact Base contract was profiled at a hash-checked pinned block; this is descriptive evidence, not an audit or safety verdict.",
              source: "Base mainnet JSON-RPC", observedAt: profile.observedAt,
              sourceSnapshotId: snapshot.id, sourceSnapshotSha256: snapshot.sha256,
              observedCount: 2 + knownFields, missingCount: optionalFields.length - knownFields, findingCount: 0,
              artifact: { id: artifact.id, kind: artifact.kind, sha256: artifact.sha256, createdAt: artifact.createdAt },
            });
          }
        } catch (error) {
          addLane("base-token-profile", { ...skippedLane("base-token-profile", "data", safeErrorMessage(error)), status: "failed", verdict: "insufficient_data" });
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
