import type { PortfolioScorecard } from "./portfolio.js";
import type { UnitReview, UnitReviewEvidence } from "./portfolio-reviews.js";
import type { UnitId } from "./types.js";

export type AttentionPrompt = "continue" | "investigate" | "harvest" | "consider_pausing";
type Envelope = { unitId: UnitId; envelopeUsdc: string; spentUsdc: string; utilizationPct: number | null; overEnvelope: boolean };

/** A bounded, read-only decision aid. It never records a review or changes policy. */
export function decisionBriefs(
  scorecards: PortfolioScorecard[],
  envelopes: Envelope[],
  latestReviews: Map<UnitId, UnitReview>,
) {
  const byEnvelope = new Map(envelopes.map((row) => [row.unitId, row]));
  return scorecards.map((unit) => {
    const latest = latestReviews.get(unit.unitId);
    const paidProof = unit.externalCustomerRecords ?? 0;
    const envelope = byEnvelope.get(unit.unitId);
    const changes: UnitReviewEvidence | null = latest ? {
      earnRecords: unit.evidence.earnRecords - latest.evidence.earnRecords,
      completedProposals: unit.evidence.completedProposals - latest.evidence.completedProposals,
      activeArtifacts: unit.evidence.activeArtifacts - latest.evidence.activeArtifacts,
      openWork: unit.evidence.openWork - latest.evidence.openWork,
      successfulRequests: unit.evidence.successfulRequests - latest.evidence.successfulRequests,
    } : null;
    const positive: string[] = [];
    const cautions: string[] = [];
    const missing: string[] = [];

    if (unit.evidence.earnRecords > 0) positive.push(`${unit.evidence.earnRecords} recorded earning ${unit.evidence.earnRecords === 1 ? "entry" : "entries"}; payment records are not customer or profit counts.`);
    if (unit.evidence.completedProposals > 0) positive.push(`${unit.evidence.completedProposals} completed proposal ${unit.evidence.completedProposals === 1 ? "record" : "records"}.`);
    if (unit.evidence.activeArtifacts > 0) positive.push(`${unit.evidence.activeArtifacts} active artifact ${unit.evidence.activeArtifacts === 1 ? "record" : "records"}; stored identity is not live byte verification.`);
    if (unit.evidence.openWork > 0) positive.push(`${unit.evidence.openWork} open work ${unit.evidence.openWork === 1 ? "item" : "items"}; these are not earned revenue.`);
    if (unit.evidence.successfulRequests > 0) positive.push(`${unit.evidence.successfulRequests} successful metered ${unit.evidence.successfulRequests === 1 ? "request" : "requests"}; traffic is not earned revenue.`);
    if (!positive.length) cautions.push("No operating proof points are recorded for this unit.");
    if (envelope?.overEnvelope) cautions.push("Recorded USDC spend exceeds this unit's planning envelope; the envelope is not spend authority.");
    if (latest?.outcome?.outcome === "missed" || latest?.outcome?.outcome === "superseded") cautions.push(`The latest milestone was ${latest.outcome.outcome}; its outcome is recorded but needs a fresh owner review.`);
    else if (unit.review?.state === "due") cautions.push("The latest milestone outcome or next review is due.");
    if (unit.status === "paused" || unit.status === "archived" || unit.status === "killed") cautions.push(`The unit is ${unit.status}; this brief cannot reactivate it.`);
    if (!latest) missing.push("An initial owner thesis, milestone, and review date are not recorded.");
    else if (!latest.outcome) missing.push("The latest milestone has no recorded outcome or supporting outcome evidence.");
    if (paidProof === 0 && unit.role !== "platform") missing.push("No owner-reviewed external customer receipt for this unit; tests and unclassified earnings are not paid demand.");
    if (unit.role === "platform" && !positive.length) missing.push("No bounded reliability or service evidence is attached to this shared platform unit.");
    if (paidProof > 0 && paidProof < 3) missing.push("Repeatability is not established by the reviewed receipt count alone.");
    if (!positive.length) missing.push("A bounded operating artifact, completion, or paid outcome is needed to test the thesis.");

    let prompt: AttentionPrompt = "investigate";
    let reason = "Identify the next small proof point before widening scope.";
    if (unit.status === "paused" || unit.status === "archived" || unit.status === "killed" || envelope?.overEnvelope || latest?.outcome?.outcome === "missed" || latest?.outcome?.outcome === "superseded" || latest?.decision === "pause_candidate" || latest?.decision === "close_candidate") {
      prompt = "consider_pausing";
      reason = unit.status === "archived" ? "This concept is outside the current focus; keep its history intact and require a deliberate owner decision before reactivation." : "Resolve the recorded hold, missed milestone, or planning-envelope exception with an owner review before adding scope.";
    } else if (latest?.decision === "harvest" && paidProof > 0) {
      prompt = "harvest";
      reason = "The owner previously chose to harvest; focus on the existing paid work and verify its repeatability.";
    } else if (paidProof > 0 && unit.review?.state !== "due") {
      prompt = "continue";
      reason = "Reviewed external customer receipts support continued attention, but do not by themselves justify more capital.";
    } else if (unit.role === "platform" && unit.review?.state !== "due") {
      prompt = "continue";
      reason = "Maintain shared infrastructure proportionately while collecting service-level evidence; direct earnings are not required for this role.";
    } else if (unit.review?.state === "due") {
      reason = "The next review or milestone outcome is due; reconcile it before forming a new thesis.";
    }

    return {
      unitId: unit.unitId,
      unitName: unit.name,
      status: unit.status,
      prompt,
      reason,
      proofFor: positive.slice(0, 5),
      proofAgainst: cautions.slice(0, 4),
      missingEvidence: missing.slice(0, 4),
      sinceReview: latest ? { period: latest.period, reviewedAt: latest.createdAt, delta: changes! } : null,
      budget: envelope ? { envelopeUsdc: envelope.envelopeUsdc, spentUsdc: envelope.spentUsdc, utilizationPct: envelope.utilizationPct, overEnvelope: envelope.overEnvelope } : null,
      currentMilestone: latest ? { period: latest.period, description: latest.milestone, nextReviewAt: latest.nextReviewAt, outcome: latest.outcome?.outcome ?? null } : null,
      ownerDecision: latest?.decision ?? null,
    };
  }).sort((a, b) => {
    const order: Record<AttentionPrompt, number> = { consider_pausing: 0, investigate: 1, continue: 2, harvest: 3 };
    return order[a.prompt] - order[b.prompt] || a.unitName.localeCompare(b.unitName);
  });
}
