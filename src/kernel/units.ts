import type { UnitId, UnitManifest } from "./types.js";

/** Strategic classification is separate from historical UnitId compatibility. */
export const FOCUS_UNIT_IDS = ["data", "markets", "security"] as const satisfies readonly UnitId[];
export const OPPORTUNITY_UNIT_IDS = ["data", "security"] as const satisfies readonly UnitId[];
export const SUPPORTING_UNIT_IDS = ["kernel", "payments"] as const satisfies readonly UnitId[];
export const ARCHIVED_UNIT_IDS = ["freelance", "growth", "labs", "treasury"] as const satisfies readonly UnitId[];

export function isFocusUnit(id: UnitId): boolean {
  return (FOCUS_UNIT_IDS as readonly UnitId[]).includes(id);
}

export function isOpportunityUnit(id: UnitId): boolean {
  return (OPPORTUNITY_UNIT_IDS as readonly UnitId[]).includes(id);
}

export const UNIT_MANIFESTS: Record<UnitId, UnitManifest> = {
  kernel: {
    id: "kernel",
    name: "Shared Kernel",
    mandate: "Shared truth, guardrails, accounting, approvals, and evidence.",
    status: "active",
    defaultRisk: "local_artifact",
    capabilities: ["ledger", "meter", "policy", "approvals"],
    budgetMicros: 0,
    killCriteria: "Never killed; simplify only.",
    policyVersion: 1,
  },
  payments: {
    id: "payments",
    name: "Payments",
    mandate: "Maintain existing Base x402 payment and settlement infrastructure; no separate growth initiative.",
    status: "active",
    defaultRisk: "read_only",
    capabilities: ["read_public_api", "reconcile_settlement", "meter"],
    budgetMicros: 35_000_000,
    killCriteria: "Deprecate a route after fewer than two paid calls in 30 days.",
    policyVersion: 1,
  },
  data: {
    id: "data",
    name: "Crypto Intelligence",
    mandate: "Source-linked crypto-market and protocol intelligence with explicit evidence limits.",
    status: "active",
    defaultRisk: "local_artifact",
    capabilities: ["read_allowlisted_sources", "create_artifact"],
    budgetMicros: 15_000_000,
    killCriteria: "Archive a feed with no buyers after four issues.",
    policyVersion: 1,
  },
  freelance: {
    id: "freelance",
    name: "Freelance",
    mandate: "Human-reviewed delivery of data and engineering work.",
    status: "archived",
    defaultRisk: "external_write",
    capabilities: ["create_job", "create_artifact", "prepare_proposal"],
    budgetMicros: 0,
    killCriteria: "Pause outreach after no first client in 21 days.",
    policyVersion: 1,
  },
  growth: {
    id: "growth",
    name: "Growth",
    mandate: "Approval-queue marketing and campaign attribution.",
    status: "archived",
    defaultRisk: "external_write",
    capabilities: ["draft", "attribute", "publish_after_approval"],
    budgetMicros: 0,
    killCriteria: "Cut a campaign with no attributed calls after two weeks.",
    policyVersion: 1,
  },
  security: {
    id: "security",
    name: "Authorized Security",
    mandate: "Defensive research and local triage only within exact, current written authorization.",
    status: "active",
    defaultRisk: "local_artifact",
    capabilities: ["read_authorized_target", "triage", "create_disclosure"],
    budgetMicros: 0,
    killCriteria: "Pause after two scoreless scoped contests.",
    policyVersion: 1,
  },
  markets: {
    id: "markets",
    name: "Crypto Markets (Paper)",
    mandate: "Read-only crypto market observations and paper-only strategy research; no live trading.",
    status: "active",
    defaultRisk: "read_only",
    capabilities: ["read_market_data", "paper_position", "paper_pnl"],
    budgetMicros: 50_000_000,
    killCriteria: "Return the desk to paper for a month after two core halts in one month.",
    policyVersion: 1,
  },
  treasury: {
    id: "treasury",
    name: "Treasury",
    mandate: "Capital preservation, reserve coverage, and read-only yield quotes.",
    status: "archived",
    defaultRisk: "read_only",
    capabilities: ["read_chain", "quote_yield", "reserve_coverage"],
    budgetMicros: 0,
    killCriteria: "Review any venue after a depeg or exploit signal.",
    policyVersion: 1,
  },
  labs: {
    id: "labs",
    name: "Labs",
    mandate: "Time-boxed experiments with explicit hypotheses and kill rules.",
    status: "archived",
    defaultRisk: "local_artifact",
    capabilities: ["propose_experiment", "evaluate_experiment"],
    budgetMicros: 0,
    killCriteria: "Kill experiments that miss their threshold inside the time box.",
    policyVersion: 1,
  },
};

export function assertUnitId(value: string): UnitId {
  if (!(value in UNIT_MANIFESTS)) throw new Error(`unknown unit ${JSON.stringify(value)}`);
  return value as UnitId;
}
