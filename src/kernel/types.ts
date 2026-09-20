export const UNIT_IDS = [
  "kernel",
  "payments",
  "data",
  "freelance",
  "growth",
  "security",
  "markets",
  "treasury",
  "labs",
] as const;

export type UnitId = (typeof UNIT_IDS)[number];
export type UnitStatus = "active" | "incubating" | "paused" | "archived" | "killed";
export type RiskClass = "read_only" | "local_artifact" | "external_write" | "financial";
export type ProposalStatus = "draft" | "pending_approval" | "approved" | "rejected" | "executing" | "completed" | "failed" | "expired";
export type Decision = "approved" | "rejected";

export interface UnitManifest {
  id: UnitId;
  name: string;
  mandate: string;
  status: UnitStatus;
  defaultRisk: RiskClass;
  capabilities: string[];
  budgetMicros: number;
  killCriteria: string;
  policyVersion: number;
}

export interface Proposal {
  id: string;
  unitId: UnitId;
  actionType: string;
  riskClass: RiskClass;
  target: Record<string, unknown>;
  expectedResult: string;
  evidenceRefs: string[];
  model?: { provider: string; model: string; runId: string };
  payload: Record<string, unknown>;
  proposalHash: string;
  status: ProposalStatus;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface Approval {
  id: string;
  proposalId: string;
  proposalHash: string;
  approver: string;
  decision: Decision;
  reason: string;
  createdAt: string;
  expiresAt: string;
}

export interface KernelEvent {
  id: string;
  unitId: UnitId;
  actor: string;
  action: string;
  idempotencyKey: string;
  outcome: "started" | "completed" | "failed" | "rejected";
  payload: Record<string, unknown>;
  evidenceRefs: string[];
  createdAt: string;
}

export interface JournalLine {
  account: string;
  unitId: UnitId;
  currency: "USD" | "USDC";
  amountMicros: number;
  direction: "debit" | "credit";
}

export interface JournalTransaction {
  id: string;
  unitId: UnitId;
  source: string;
  externalRef?: string;
  note: string;
  createdAt: string;
  lines: JournalLine[];
}

export interface AssetLot {
  id: string;
  unitId: UnitId;
  asset: string;
  chain: string;
  quantityAtomic: string;
  decimals: number;
  markUsdMicros?: number;
  asOf: string;
  source: string;
  classification: "paper" | "actual";
}

export interface Artifact {
  id: string;
  unitId: UnitId;
  kind: string;
  path: string;
  sha256: string;
  schemaVersion: string;
  createdAt: string;
  retention: "active" | "archived" | "expired";
  metadata: Record<string, unknown>;
}

export interface SourceSnapshot {
  id: string;
  source: string;
  retrievedAt: string;
  schemaVersion: string;
  sha256: string;
  freshness: "fresh" | "stale" | "unknown";
  data: Record<string, unknown>;
}

export interface MeterEventRecord {
  id: string;
  ts: string;
  route: string;
  network: string;
  amountMicros: number;
  ok: boolean;
  ms: number;
  ref: string;
}

export interface FreelanceJob {
  id: string;
  platform: string;
  title: string;
  status: "lead" | "qualified" | "proposal" | "accepted" | "in_progress" | "review" | "delivered" | "paid" | "closed";
  scope: string;
  acceptanceCriteria: string[];
  amountMicros: number;
  currency: "USD" | "USDC";
  dueAt?: string;
  artifactRefs: string[];
  paymentRef?: string;
  reviewStatus: "pending" | "approved" | "changes_requested";
  reconciliationStatus: "unreconciled" | "reconciled";
  createdAt: string;
  updatedAt: string;
}

export interface SecurityTarget {
  id: string;
  program: string;
  owner: string;
  inScope: string[];
  outOfScope: string[];
  allowedMethods: string[];
  rateLimitPerMinute: number;
  disclosureChannel: string;
  authorizationEvidence: string;
  authorizationExpiresAt: string;
  status: "active" | "expired" | "paused";
}
