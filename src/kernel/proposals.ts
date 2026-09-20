import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import { assertProposalPolicy, canExecuteProposal, hashProposal, requiresApproval, type ProposalPolicyInput } from "./policy.js";
import { assertUnitId } from "./units.js";
import { assertUnitOperational } from "./unit-state.js";
import type { Approval, Proposal, ProposalStatus, UnitId } from "./types.js";

interface ProposalRow {
  id: string;
  unit_id: string;
  action_type: string;
  risk_class: Proposal["riskClass"];
  target_json: string;
  expected_result: string;
  evidence_json: string;
  model_json: string | null;
  payload_json: string;
  proposal_hash: string;
  status: ProposalStatus;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

interface ApprovalRow {
  id: string;
  proposal_id: string;
  proposal_hash: string;
  approver: string;
  decision: Approval["decision"];
  reason: string;
  created_at: string;
  expires_at: string;
  idempotency_key?: string | null;
}

function parseRow(row: ProposalRow): Proposal {
  return {
    id: row.id,
    unitId: assertUnitId(row.unit_id),
    actionType: row.action_type,
    riskClass: row.risk_class,
    target: JSON.parse(row.target_json) as Record<string, unknown>,
    expectedResult: row.expected_result,
    evidenceRefs: JSON.parse(row.evidence_json) as string[],
    model: row.model_json ? JSON.parse(row.model_json) as Proposal["model"] : undefined,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    proposalHash: row.proposal_hash,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  };
}

function getRow(id: string): ProposalRow | undefined {
  return getDatabase().prepare("SELECT * FROM proposals WHERE id=?").get(id) as ProposalRow | undefined;
}

function getRowIn(db: ReturnType<typeof getDatabase>, id: string): ProposalRow | undefined {
  return db.prepare("SELECT * FROM proposals WHERE id=?").get(id) as ProposalRow | undefined;
}

export interface CreateProposalInput extends ProposalPolicyInput {
  id?: string;
  model?: Proposal["model"];
  idempotencyKey: string;
  expiresAt?: string;
}

export function createProposal(input: CreateProposalInput): Proposal {
  const expiresAt = input.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new Error("proposal expiry must be a valid future timestamp");
  if (expiry > Date.now() + 7 * 24 * 60 * 60 * 1000) throw new Error("proposal expiry cannot exceed seven days");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(input.idempotencyKey)) throw new Error("proposal idempotency key is invalid");
  if (input.id !== undefined && !/^[A-Za-z0-9:_-]{1,160}$/.test(input.id)) throw new Error("proposal id is invalid");
  if (input.model !== undefined && (!input.model || typeof input.model !== "object" || typeof input.model.provider !== "string" || typeof input.model.model !== "string" || typeof input.model.runId !== "string" || input.model.provider.length > 80 || input.model.model.length > 160 || input.model.runId.length > 160)) throw new Error("proposal model metadata is invalid");
  assertProposalPolicy(input);
  assertUnitOperational(input.unitId);
  const proposal: Proposal = {
    id: input.id ?? `proposal-${crypto.randomUUID()}`,
    unitId: input.unitId,
    actionType: input.actionType,
    riskClass: input.riskClass,
    target: input.target,
    expectedResult: input.expectedResult,
    evidenceRefs: input.evidenceRefs,
    model: input.model,
    payload: input.payload,
    proposalHash: "",
    status: "pending_approval",
    idempotencyKey: input.idempotencyKey,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: new Date(expiry).toISOString(),
  };
  proposal.proposalHash = hashProposal(proposal);
  return withWriteTransaction((db) => {
    const existing = db.prepare("SELECT * FROM proposals WHERE idempotency_key=?").get(proposal.idempotencyKey) as ProposalRow | undefined;
    if (existing) {
      const found = parseRow(existing);
      if (found.proposalHash !== proposal.proposalHash) throw new Error("proposal idempotency key conflicts with a different proposal");
      return found;
    }
    db.prepare(`
      INSERT INTO proposals(id, unit_id, action_type, risk_class, target_json, expected_result, evidence_json, model_json, payload_json, proposal_hash, status, idempotency_key, created_at, updated_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      proposal.id,
      proposal.unitId,
      proposal.actionType,
      proposal.riskClass,
      JSON.stringify(proposal.target),
      proposal.expectedResult,
      JSON.stringify(proposal.evidenceRefs),
      proposal.model ? JSON.stringify(proposal.model) : null,
      JSON.stringify(proposal.payload),
      proposal.proposalHash,
      proposal.status,
      proposal.idempotencyKey,
      proposal.createdAt,
      proposal.updatedAt,
      proposal.expiresAt,
    );
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      `event-${proposal.id}`, proposal.unitId, "agent", "proposal_created", `proposal-created:${proposal.id}`, "completed", JSON.stringify({ proposalId: proposal.id, actionType: proposal.actionType }), JSON.stringify(proposal.evidenceRefs), proposal.createdAt,
    );
    return proposal;
  });
}

export function getProposal(id: string): Proposal | undefined {
  const row = getRow(id);
  return row ? parseRow(row) : undefined;
}

export function listProposals(status?: ProposalStatus): Proposal[] {
  const rows = (status
    ? getDatabase().prepare("SELECT * FROM proposals WHERE status=? ORDER BY created_at DESC").all(status)
    : getDatabase().prepare("SELECT * FROM proposals ORDER BY created_at DESC").all()) as ProposalRow[];
  return rows.map(parseRow);
}

function approvalFromRow(row: ApprovalRow): Approval {
  return { id: row.id, proposalId: row.proposal_id, proposalHash: row.proposal_hash, approver: row.approver, decision: row.decision, reason: row.reason, createdAt: row.created_at, expiresAt: row.expires_at };
}

function latestApproval(db: ReturnType<typeof getDatabase>, proposalId: string): Approval | undefined {
  const row = db.prepare("SELECT id, proposal_id, proposal_hash, approver, decision, reason, created_at, expires_at, idempotency_key FROM approvals WHERE proposal_id=? ORDER BY created_at DESC, id DESC LIMIT 1").get(proposalId) as ApprovalRow | undefined;
  return row ? approvalFromRow(row) : undefined;
}

function expireRow(db: ReturnType<typeof getDatabase>, row: ProposalRow, expiredAt = new Date().toISOString()): ProposalRow {
  const updated = db.prepare("UPDATE proposals SET status='expired', updated_at=? WHERE id=? AND status IN ('pending_approval','approved')").run(expiredAt, row.id);
  if (updated.changes !== 1) return row;
  db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, 'system', 'proposal_expired', ?, 'completed', ?, ?, ?)").run(
    `event-proposal-expired-${row.id}`, row.unit_id, `proposal-expired:${row.id}`, JSON.stringify({ proposalId: row.id, proposalHash: row.proposal_hash, previousStatus: row.status }), row.evidence_json, expiredAt,
  );
  return { ...row, status: "expired", updated_at: expiredAt };
}

function expireIfNeeded(db: ReturnType<typeof getDatabase>, row: ProposalRow): ProposalRow {
  if (["pending_approval", "approved"].includes(row.status) && Date.parse(row.expires_at) <= Date.now()) {
    return expireRow(db, row);
  }
  return row;
}

export function approveProposal(id: string, approver = "owner", reason = "approved", expectedHash?: string, idempotencyKey = `approval-${crypto.randomUUID()}`) : Proposal {
  if (!approver || typeof approver !== "string" || approver.length > 120 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(approver)) throw new Error("approver is required");
  if (typeof reason !== "string" || reason.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(reason)) throw new Error("approval reason is too long");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("approval idempotency key is invalid");
  if (expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error("proposal hash mismatch");
  return withWriteTransaction((db) => {
    let row = getRowIn(db, id);
    if (!row) throw new Error(`proposal not found: ${id}`);
    assertUnitOperational(row.unit_id);
    row = expireIfNeeded(db, row);
    if (expectedHash !== undefined && expectedHash !== row.proposal_hash) throw new Error("proposal hash mismatch");
    if (row.status === "approved") return parseRow(row);
    if (row.status !== "pending_approval") throw new Error(`proposal is ${row.status}`);
    const prior = db.prepare("SELECT proposal_id, proposal_hash, decision FROM approvals WHERE idempotency_key=?").get(idempotencyKey) as { proposal_id: string; proposal_hash: string; decision: string } | undefined;
    if (prior) {
      if (prior.proposal_id !== id || prior.proposal_hash !== row.proposal_hash || prior.decision !== "approved") throw new Error("approval idempotency key conflicts");
      return parseRow({ ...row, status: "approved" });
    }
    const createdAt = new Date().toISOString();
    const approvalId = `approval-${crypto.randomUUID()}`;
    db.prepare("INSERT INTO approvals(id, proposal_id, proposal_hash, approver, decision, reason, created_at, expires_at, idempotency_key) VALUES (?, ?, ?, ?, 'approved', ?, ?, ?, ?)").run(approvalId, id, row.proposal_hash, approver, reason, createdAt, row.expires_at, idempotencyKey);
    db.prepare("UPDATE proposals SET status='approved', updated_at=? WHERE id=?").run(createdAt, id);
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      `event-${approvalId}`, row.unit_id, approver, "proposal_approved", `approval:${approvalId}`, "completed", JSON.stringify({ proposalId: id, proposalHash: row.proposal_hash }), row.evidence_json, createdAt,
    );
    return parseRow({ ...row, status: "approved", updated_at: createdAt });
  });
}

export function rejectProposal(id: string, approver = "owner", reason = "rejected", expectedHash?: string, idempotencyKey = `rejection-${crypto.randomUUID()}`): Proposal {
  if (!approver || typeof approver !== "string" || approver.length > 120 || typeof reason !== "string" || reason.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(`${approver}${reason}`)) throw new Error("rejection metadata is invalid");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("rejection idempotency key is invalid");
  if (expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error("proposal hash mismatch");
  return withWriteTransaction((db) => {
    let row = getRowIn(db, id);
    if (!row) throw new Error(`proposal not found: ${id}`);
    row = expireIfNeeded(db, row);
    if (expectedHash !== undefined && expectedHash !== row.proposal_hash) throw new Error("proposal hash mismatch");
    if (row.status !== "pending_approval") throw new Error(`proposal is ${row.status}`);
    const prior = db.prepare("SELECT proposal_id, proposal_hash, decision FROM approvals WHERE idempotency_key=?").get(idempotencyKey) as { proposal_id: string; proposal_hash: string; decision: string } | undefined;
    if (prior) {
      if (prior.proposal_id !== id || prior.proposal_hash !== row.proposal_hash || prior.decision !== "rejected") throw new Error("rejection idempotency key conflicts");
      return parseRow({ ...row, status: "rejected" });
    }
    const createdAt = new Date().toISOString();
    const approvalId = `approval-${crypto.randomUUID()}`;
    db.prepare("INSERT INTO approvals(id, proposal_id, proposal_hash, approver, decision, reason, created_at, expires_at, idempotency_key) VALUES (?, ?, ?, ?, 'rejected', ?, ?, ?, ?)").run(approvalId, id, row.proposal_hash, approver, reason, createdAt, row.expires_at, idempotencyKey);
    db.prepare("UPDATE proposals SET status='rejected', updated_at=? WHERE id=?").run(createdAt, id);
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      `event-${approvalId}`, row.unit_id, approver, "proposal_rejected", `rejection:${approvalId}`, "rejected", JSON.stringify({ proposalId: id, proposalHash: row.proposal_hash }), row.evidence_json, createdAt,
    );
    return parseRow({ ...row, status: "rejected", updated_at: createdAt });
  });
}

export interface ProposalExecutionResult {
  status: "completed";
  receipt?: Record<string, unknown>;
}

export type ProposalExecutor = (proposal: Proposal) => Promise<{ receipt?: Record<string, unknown> }>;

export async function executeApprovedProposal(id: string, executor: ProposalExecutor, actor = "owner", expectedHash?: string, idempotencyKey = `execution:${id}`): Promise<ProposalExecutionResult> {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(id)) throw new Error("proposal id is invalid");
  if (!actor || actor.length > 120 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(actor)) throw new Error("execution actor is invalid");
  if (expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error("proposal hash mismatch");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("execution idempotency key is invalid");
  const proposal = withWriteTransaction((db) => {
    let row = getRowIn(db, id);
    if (!row) throw new Error(`proposal not found: ${id}`);
    row = expireIfNeeded(db, row);
    if (expectedHash !== undefined && expectedHash !== row.proposal_hash) throw new Error("proposal hash mismatch");
    const approval = latestApproval(db, id);
    const decision = canExecuteProposal(row.status, row.risk_class, row.expires_at, Boolean(approval && approval.decision === "approved" && approval.proposalHash === row.proposal_hash && Date.parse(approval.expiresAt) > Date.now()));
    if (!decision.ok) throw new Error(decision.reason);
    const parsed = parseRow(row);
    if (hashProposal(parsed) !== row.proposal_hash || parsed.proposalHash !== row.proposal_hash) throw new Error("proposal hash mismatch");
    assertUnitOperational(parsed.unitId);
    const startedAt = new Date().toISOString();
    const updated = db.prepare("UPDATE proposals SET status='executing', updated_at=? WHERE id=? AND status='approved'").run(startedAt, id);
    if (updated.changes !== 1) throw new Error("proposal changed while execution was being started");
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      `event-exec-start-${id}`, row.unit_id, actor, "proposal_execution_started", `execution-start:${id}:${idempotencyKey}`, "started", JSON.stringify({ proposalId: id, proposalHash: row.proposal_hash, idempotencyKey }), row.evidence_json, startedAt,
    );
    return parseRow({ ...row, status: "executing", updated_at: startedAt });
  });
  try {
    const result = await executor(proposal);
    withWriteTransaction((db) => {
      const finishedAt = new Date().toISOString();
      db.prepare("UPDATE proposals SET status='completed', updated_at=? WHERE id=? AND status='executing'").run(finishedAt, id);
      db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        `event-exec-done-${id}`, proposal.unitId, actor, "proposal_execution_completed", `execution-done:${id}:${idempotencyKey}`, "completed", JSON.stringify({ proposalId: id, idempotencyKey, receipt: result.receipt ?? null }), JSON.stringify(proposal.evidenceRefs), finishedAt,
      );
    });
    return { status: "completed", receipt: result.receipt };
  } catch (error) {
    withWriteTransaction((db) => {
      const failedAt = new Date().toISOString();
      db.prepare("UPDATE proposals SET status='failed', updated_at=? WHERE id=? AND status='executing'").run(failedAt, id);
      db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        `event-exec-fail-${id}`, proposal.unitId, actor, "proposal_execution_failed", `execution-failed:${id}:${idempotencyKey}`, "failed", JSON.stringify({ proposalId: id, idempotencyKey, error: error instanceof Error ? error.message.slice(0, 240) : "unknown" }), JSON.stringify(proposal.evidenceRefs), failedAt,
      );
    });
    throw error;
  }
}

export function expireProposals(): number {
  return withWriteTransaction((db) => {
    const expiredAt = new Date().toISOString();
    const rows = db.prepare("SELECT * FROM proposals WHERE status IN ('pending_approval','approved') AND expires_at <= ? ORDER BY expires_at, id").all(expiredAt) as ProposalRow[];
    let count = 0;
    for (const row of rows) if (expireRow(db, row, expiredAt).status === "expired") count += 1;
    return count;
  });
}

export function approvalFor(proposalId: string): Approval | undefined {
  return latestApproval(getDatabase(), proposalId);
}

export function proposalRequiresApproval(proposal: Proposal): boolean {
  return requiresApproval(proposal.riskClass);
}
