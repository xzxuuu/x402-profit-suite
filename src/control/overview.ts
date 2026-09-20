import { NETWORKS } from "../config.js";
import { getDatabase } from "../kernel/database.js";
import { listUnitStates } from "../kernel/unit-state.js";
import { listProposals } from "../kernel/proposals.js";
import { listFreelanceJobs } from "../kernel/jobs.js";
import { freelanceNext } from "../kernel/freelance-next.js";
import { paymentMetrics } from "../kernel/payments.js";
import { revenueOverview } from "../kernel/revenue.js";
import { listAuditEvents } from "../kernel/audit.js";
import { listArtifactSummaries } from "../kernel/artifact-summaries.js";
import { listBuildNotes } from "./build-notes.js";
import { portfolioOverview } from "../kernel/portfolio.js";
import { listAutonomyRuns } from "../kernel/autonomy.js";
import { governanceDebtSnapshot } from "../kernel/governance-debt.js";
import { attentionQueue } from "./attention.js";
import { listUnitReviews } from "../kernel/portfolio-reviews.js";
import { revenuePipelineOverview } from "../kernel/revenue-pipeline.js";
import { listResearchAgentRuns } from "../kernel/research-agent.js";

export interface WorkspaceBoundary {
  id: string;
  label: string;
  state: string;
  detail: string;
  tone: "active" | "guarded";
}

/** Build the exact data transfer object consumed by the private homepage. */
export function workspaceOverview({ writeMode = false, remote = false } = {}) {
  const proposals = listProposals();
  const jobs = listFreelanceJobs();
  const now = new Date();
  const work = freelanceNext(jobs, now);
  const units = listUnitStates();
  const debt = governanceDebtSnapshot(getDatabase(), now);
  const focusedUnitIds = new Set(["data", "security"]);
  const attention = attentionQueue(
    [],
    debt.items.filter(item => focusedUnitIds.has(item.unitId)),
    proposals.filter(proposal => focusedUnitIds.has(proposal.unitId)),
    units,
    now,
  );
  // Keep every queue job link resolvable even when locale sorting differs from
  // the queue's stable source-key ordering. At most eight extra rows are added.
  const selectedJobs = new Set(attention.items.filter(item => item.source === "work").map(item => item.key.slice(5)));
  const visibleWork = work.filter((item, index) => index < 20 || selectedJobs.has(item.id));
  const publicNetwork = NETWORKS[0] === "eip155:8453" ? "Base mainnet only" : "Base testnet only";
  const boundaries: WorkspaceBoundary[] = [
    {
      id: "workspace-access",
      label: "Workspace access",
      state: remote ? "Owner authenticated" : "Loopback only",
      detail: remote ? "Cloudflare Access and origin verification protect this read-only view." : "The local console binds to 127.0.0.1.",
      tone: "active",
    },
    {
      id: "workspace-writes",
      label: "Workspace writes",
      state: writeMode ? "Local decisions enabled" : "Disabled",
      detail: writeMode ? "Approved local actions still require exact hashes and idempotency keys." : "This workspace cannot mutate control-plane records.",
      tone: writeMode ? "active" : "guarded",
    },
    {
      id: "financial-execution",
      label: "Financial execution",
      state: "Disabled",
      detail: "Trading, transfers, deposits, lending, bridging, and yield execution remain disabled.",
      tone: "guarded",
    },
    {
      id: "public-payments",
      label: "Public payment rail",
      state: publicNetwork,
      detail: "Existing x402 products keep their current prices. Solana public payments remain disabled.",
      tone: "active",
    },
  ];

  return {
    writeMode,
    attention,
    workSummary: { totalOpen: work.length, loaded: visibleWork.length },
    revenue: revenueOverview(getDatabase()),
    revenuePipeline: revenuePipelineOverview(getDatabase(), now),
    paymentMetrics: paymentMetrics().map(({ route, productName, price, calls, successes, completionPct, meteredValueUsdc }) => ({ route, productName, price, calls, successes, completionPct, meteredValueUsdc })),
    units: units.map(({ id, name, mandate, status, defaultRisk }) => ({ id, name, mandate, status, defaultRisk })),
    proposalCounts: proposals.reduce<Record<string, number>>((counts, proposal) => { counts[proposal.status] = (counts[proposal.status] ?? 0) + 1; return counts; }, {}),
    freelanceNext: visibleWork.map(({ id, status, action, overdue, dueAt }) => ({ id, status, action, overdue, dueAt })),
    artifactSummaries: listArtifactSummaries(),
    recentEvents: listAuditEvents(),
    buildNotes: listBuildNotes(),
    portfolio: { ...portfolioOverview(getDatabase(), now), reviewObligationUnitIds: [...new Set(debt.items.map(item => item.unitId))] },
    autonomyRuns: listAutonomyRuns(getDatabase(), 10).map((run) => ({
      unitId: run.unitId, action: run.action, verdict: run.verdict, status: run.status,
      reason: run.status === "failed" ? "Local run failed; inspect its audit record on the owner machine." : run.reason,
      startedAt: run.startedAt, completedAt: run.completedAt,
      candidates: run.candidates?.map(({ unitId, verdict, reason, selected }) => ({ unitId, verdict, reason, selected })),
      experiment: run.experiment ? {
        assumption: run.experiment.assumption, successCriterion: run.experiment.successCriterion,
        reviewAt: run.experiment.reviewAt, deliverable: run.experiment.deliverable, stopCondition: run.experiment.stopCondition,
        outcome: listUnitReviews(run.unitId ?? undefined).find(review => review.id === run.experiment?.reviewId)?.outcome?.outcome ?? null,
      } : null,
      shadow: run.shadow.map(({ lane, verdict, reason, proposedSizeUsdc, source, quotedAt, ageSeconds, costs, gates }) => ({ lane, verdict, reason, proposedSizeUsdc, source, quotedAt, ageSeconds, costs, gates })),
    })),
    researchAgentRuns: listResearchAgentRuns(getDatabase(), 10).map((run) => ({
      status: run.status,
      policyVersion: run.policyVersion,
      policyVerdict: run.policyVerdict,
      selectedActions: run.selectedActions,
      inputSha256: run.inputSha256,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      externalEffects: { publicReadRequests: run.externalEffects.publicReadRequests, targetRequests: run.externalEffects.targetRequests },
      lanes: run.lanes.map((lane) => {
        const observedAt = lane.observedAt ? Date.parse(lane.observedAt) : Number.NaN;
        const evidenceAgeSeconds = Number.isFinite(observedAt) && observedAt <= now.getTime()
          ? Math.floor((now.getTime() - observedAt) / 1_000)
          : null;
        return {
          lane: lane.lane,
          status: lane.status,
          verdict: lane.verdict,
          source: lane.source,
          evidenceAgeSeconds,
          observedCount: lane.observedCount,
          missingCount: lane.missingCount,
          findingCount: lane.findingCount,
          sourceSnapshotSha256: lane.sourceSnapshotSha256,
          artifact: lane.artifact ? { kind: lane.artifact.kind, sha256: lane.artifact.sha256, createdAt: lane.artifact.createdAt } : null,
        };
      }),
    })),
    workspaceBoundaries: boundaries,
  };
}
