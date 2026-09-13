import { createHash } from "node:crypto";
import { UNIT_MANIFESTS, assertUnitId } from "./units.js";
import type { Proposal, ProposalStatus, RiskClass, UnitId } from "./types.js";

const MAX_PROPOSAL_BYTES = 64 * 1024;

export interface ProposalPolicyInput {
  unitId: UnitId;
  actionType: string;
  riskClass: RiskClass;
  target: Record<string, unknown>;
  payload: Record<string, unknown>;
  expectedResult: string;
  evidenceRefs: string[];
}

export const ACTION_RISK: Record<string, RiskClass> = {
  read_snapshot: "read_only",
  reconcile_settlement: "local_artifact",
  create_artifact: "local_artifact",
  generate_report: "local_artifact",
  prepare_freelance_proposal: "local_artifact",
  draft_post: "local_artifact",
  create_disclosure: "local_artifact",
  publish_post: "external_write",
  submit_bounty: "external_write",
  paper_trade: "local_artifact",
  quote_treasury: "read_only",
  financial_trade: "financial",
  transfer_funds: "financial",
  yield_deposit: "financial",
};

export function requiresApproval(riskClass: RiskClass): boolean {
  return riskClass !== "read_only";
}

export function assertProposalPolicy(input: ProposalPolicyInput): void {
  assertUnitId(input.unitId);
  if (!input.actionType || !/^[a-z][a-z0-9_]{1,63}$/.test(input.actionType)) throw new Error("proposal actionType is invalid");
  if (ACTION_RISK[input.actionType] && ACTION_RISK[input.actionType] !== input.riskClass) throw new Error("proposal risk class does not match its action type");
  if (input.riskClass === "financial") throw new Error("financial actions are disabled in paper-only mode");
  if (input.unitId === "markets" && input.riskClass !== "read_only" && input.actionType !== "paper_trade") throw new Error("markets may only create paper actions");
  if (input.unitId === "treasury" && input.riskClass !== "read_only") throw new Error("treasury is read-only in this release");
  if (input.actionType === "publish_post" && input.unitId !== "growth") throw new Error("only the growth unit may publish posts");
  if (input.actionType === "submit_bounty" && input.unitId !== "security") throw new Error("only the security unit may submit bounty reports");
  if (input.actionType === "create_disclosure" && input.unitId !== "security") throw new Error("only the security unit may create disclosures");
  if (input.actionType === "reconcile_settlement" && input.unitId !== "payments") throw new Error("only the payments unit may reconcile settlements");
  if (!input.expectedResult || input.expectedResult.length > 2000) throw new Error("proposal expectedResult is invalid");
  if (!Array.isArray(input.evidenceRefs) || input.evidenceRefs.length > 50 || input.evidenceRefs.some((ref) => typeof ref !== "string" || ref.length > 200)) throw new Error("proposal evidence references are invalid");
  if (!input.target || typeof input.target !== "object" || Array.isArray(input.target) || !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) throw new Error("proposal target and payload must be objects");
  const serialized = JSON.stringify({ target: input.target, payload: input.payload });
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > MAX_PROPOSAL_BYTES) throw new Error("proposal payload is too large");
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}

export function hashProposal(value: Pick<Proposal, "unitId" | "actionType" | "riskClass" | "target" | "expectedResult" | "evidenceRefs" | "model" | "payload" | "idempotencyKey" | "expiresAt">): string {
  return createHash("sha256").update(canonical({
    unitId: value.unitId,
    actionType: value.actionType,
    riskClass: value.riskClass,
    target: value.target,
    expectedResult: value.expectedResult,
    evidenceRefs: value.evidenceRefs,
    model: value.model ?? null,
    payload: value.payload,
    idempotencyKey: value.idempotencyKey,
    expiresAt: value.expiresAt,
  })).digest("hex");
}

export function canExecuteProposal(status: ProposalStatus, riskClass: RiskClass, expiresAt: string, hasMatchingApproval: boolean): { ok: boolean; reason?: string } {
  if (riskClass === "financial") return { ok: false, reason: "financial execution is disabled" };
  if (status !== "approved") return { ok: false, reason: `proposal is ${status}, not approved` };
  if (Date.parse(expiresAt) <= Date.now()) return { ok: false, reason: "proposal approval expired" };
  if (requiresApproval(riskClass) && !hasMatchingApproval) return { ok: false, reason: "matching owner approval is required" };
  return { ok: true };
}

export function unitAllows(unitId: UnitId, capability: string): boolean {
  return UNIT_MANIFESTS[unitId].capabilities.includes(capability);
}
