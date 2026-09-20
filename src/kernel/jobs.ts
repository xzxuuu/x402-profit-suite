import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import { assertUnitOperational } from "./unit-state.js";
import { insertEarn } from "./accounting.js";
import type { FreelanceJob } from "./types.js";

const JOB_STATUSES: FreelanceJob["status"][] = ["lead", "qualified", "proposal", "accepted", "in_progress", "review", "delivered", "paid", "closed"];
const TRANSITIONS: Record<FreelanceJob["status"], FreelanceJob["status"][]> = {
  lead: ["qualified", "closed"],
  qualified: ["proposal", "closed"],
  proposal: ["accepted", "closed"],
  accepted: ["in_progress", "closed"],
  in_progress: ["review", "closed"],
  review: ["delivered", "in_progress", "closed"],
  delivered: ["paid", "closed"],
  paid: ["closed"],
  closed: [],
};

export interface CreateFreelanceJobInput {
  id?: string;
  platform: string;
  title: string;
  scope: string;
  acceptanceCriteria: string[];
  amountMicros: number;
  currency: "USD" | "USDC";
  dueAt?: string;
  artifactRefs?: string[];
}

function bounded(name: string, value: string, max: number): string {
  if (!value || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`${name} is invalid`);
  return value;
}

function parseRow(row: any): FreelanceJob {
  return {
    id: row.id,
    platform: row.platform,
    title: row.title,
    status: row.status,
    scope: row.scope,
    acceptanceCriteria: JSON.parse(row.acceptance_json) as string[],
    amountMicros: row.amount_micros,
    currency: row.currency,
    ...(row.due_at ? { dueAt: row.due_at } : {}),
    artifactRefs: JSON.parse(row.artifact_refs_json) as string[],
    ...(row.payment_ref ? { paymentRef: row.payment_ref } : {}),
    reviewStatus: row.review_status,
    reconciliationStatus: row.reconciliation_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function event(db: ReturnType<typeof getDatabase>, job: FreelanceJob, action: string, payload: Record<string, unknown>, idempotencyKey: string): void {
  db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, 'freelance', 'owner', ?, ?, 'completed', ?, ?, ?)").run(
    `event-job-${crypto.randomUUID()}`, action, idempotencyKey, JSON.stringify(payload), JSON.stringify(job.artifactRefs), job.updatedAt,
  );
}

export function createFreelanceJob(input: CreateFreelanceJobInput): FreelanceJob {
  if (input.id && !/^[A-Za-z0-9:_-]{1,120}$/.test(input.id)) throw new Error("job id is invalid");
  const platform = bounded("platform", input.platform, 120);
  const title = bounded("title", input.title, 240);
  const scope = bounded("scope", input.scope, 8_000);
  if (!Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length < 1 || input.acceptanceCriteria.length > 30 || input.acceptanceCriteria.some((value) => typeof value !== "string" || !value || value.length > 500)) throw new Error("acceptance criteria are invalid");
  if (!Number.isSafeInteger(input.amountMicros) || input.amountMicros <= 0) throw new Error("job amount must be a positive atomic integer");
  if (input.currency !== "USD" && input.currency !== "USDC") throw new Error("job currency is invalid");
  if (input.dueAt && !Number.isFinite(Date.parse(input.dueAt))) throw new Error("job dueAt is invalid");
  const artifactRefs = input.artifactRefs ?? [];
  if (artifactRefs.length > 50 || artifactRefs.some((value) => !/^[A-Za-z0-9:_./-]{1,240}$/.test(value))) throw new Error("job artifact references are invalid");
  const now = new Date().toISOString();
  const job: FreelanceJob = { id: input.id ?? `job-${crypto.randomUUID()}`, platform, title, status: "lead", scope, acceptanceCriteria: input.acceptanceCriteria, amountMicros: input.amountMicros, currency: input.currency, ...(input.dueAt ? { dueAt: input.dueAt } : {}), artifactRefs, reviewStatus: "pending", reconciliationStatus: "unreconciled", createdAt: now, updatedAt: now };
  // Archived marketplace intake stays recoverable, but no new jobs enter it by default.
  assertUnitOperational("freelance");
  return withWriteTransaction((db) => {
    db.prepare("INSERT INTO freelance_jobs(id, platform, title, status, scope, acceptance_json, amount_micros, currency, due_at, artifact_refs_json, review_status, reconciliation_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      job.id, job.platform, job.title, job.status, job.scope, JSON.stringify(job.acceptanceCriteria), job.amountMicros, job.currency, job.dueAt ?? null, JSON.stringify(job.artifactRefs), job.reviewStatus, job.reconciliationStatus, job.createdAt, job.updatedAt,
    );
    event(db, job, "freelance_job_created", { jobId: job.id, status: job.status }, `freelance:create:${job.id}`);
    return job;
  });
}

export function listFreelanceJobs(status?: FreelanceJob["status"]): FreelanceJob[] {
  if (status && !JOB_STATUSES.includes(status)) throw new Error("job status is invalid");
  const rows = (status ? getDatabase().prepare("SELECT * FROM freelance_jobs WHERE status=? ORDER BY created_at DESC").all(status) : getDatabase().prepare("SELECT * FROM freelance_jobs ORDER BY created_at DESC").all()) as any[];
  return rows.map(parseRow);
}

export function getFreelanceJob(id: string): FreelanceJob | undefined {
  const row = getDatabase().prepare("SELECT * FROM freelance_jobs WHERE id=?").get(id) as any;
  return row ? parseRow(row) : undefined;
}

export function transitionFreelanceJob(id: string, status: FreelanceJob["status"], metadata: { artifactRefs?: string[]; paymentRef?: string } = {}): FreelanceJob {
  if (!JOB_STATUSES.includes(status)) throw new Error("job status is invalid");
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT * FROM freelance_jobs WHERE id=?").get(id) as any;
    if (!row) throw new Error(`freelance job not found: ${id}`);
    const current = parseRow(row);
    if (current.status !== status && !TRANSITIONS[current.status].includes(status)) throw new Error(`invalid job transition ${current.status}->${status}`);
    const artifactRefs = metadata.artifactRefs ?? current.artifactRefs;
    if (artifactRefs.length > 50 || artifactRefs.some((value) => !/^[A-Za-z0-9:_./-]{1,240}$/.test(value))) throw new Error("job artifact references are invalid");
    const artifactsChanged = JSON.stringify(artifactRefs) !== JSON.stringify(current.artifactRefs);
    if (artifactsChanged && ["delivered", "paid", "closed"].includes(current.status)) throw new Error("delivered or closed job artifacts cannot be changed");
    const reviewStatus = artifactsChanged || (current.status === "review" && status === "in_progress") ? "pending" : current.reviewStatus;
    if (current.status === "review" && status === "delivered" && reviewStatus !== "approved") throw new Error("delivery requires an approved human review of the current artifacts");
    const paymentRef = metadata.paymentRef ?? current.paymentRef;
    if (current.reconciliationStatus === "reconciled" && paymentRef !== current.paymentRef) throw new Error("reconciled payment reference cannot be changed");
    if (current.status === "paid" && status === "closed" && current.reconciliationStatus !== "reconciled") throw new Error("paid job requires reconciliation before closing");
    if (status === "paid" && !paymentRef) throw new Error("paid job requires a public payment reference");
    if (paymentRef && !/^[A-Za-z0-9:_-]{1,240}$/.test(paymentRef)) throw new Error("payment reference is invalid");
    if (current.status === status && JSON.stringify(artifactRefs) === JSON.stringify(current.artifactRefs) && paymentRef === current.paymentRef) return current;
    const updatedAt = new Date().toISOString();
    db.prepare("UPDATE freelance_jobs SET status=?, artifact_refs_json=?, payment_ref=?, review_status=?, updated_at=? WHERE id=?").run(status, JSON.stringify(artifactRefs), paymentRef ?? null, reviewStatus, updatedAt, id);
    const next = { ...current, status, artifactRefs, reviewStatus, ...(paymentRef ? { paymentRef } : {}), updatedAt };
    const transitionKey = `freelance:transition:${id}:${crypto.randomUUID()}`;
    event(db, next, "freelance_job_transitioned", { jobId: id, from: current.status, to: status, paymentRef: paymentRef ?? null, previousArtifactRefs: current.artifactRefs, previousReviewStatus: current.reviewStatus, reviewStatus }, transitionKey);
    return next;
  });
}

export function setFreelanceReviewStatus(id: string, reviewStatus: FreelanceJob["reviewStatus"]): FreelanceJob {
  if (!["pending", "approved", "changes_requested"].includes(reviewStatus)) throw new Error("review status is invalid");
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT * FROM freelance_jobs WHERE id=?").get(id) as any;
    if (!row) throw new Error(`freelance job not found: ${id}`);
    const current = parseRow(row);
    if (reviewStatus !== "pending" && current.status !== "review") throw new Error("human review can only be decided while a job is in review");
    if (current.reviewStatus === reviewStatus) return current;
    const updatedAt = new Date().toISOString();
    db.prepare("UPDATE freelance_jobs SET review_status=?, updated_at=? WHERE id=?").run(reviewStatus, updatedAt, id);
    const next = { ...current, reviewStatus, updatedAt };
    event(db, next, "freelance_review_updated", { jobId: id, previousReviewStatus: current.reviewStatus, reviewStatus }, `freelance:review:${id}:${crypto.randomUUID()}`);
    return next;
  });
}

/** Replace references at the current lifecycle state in one write transaction. */
export function setFreelanceArtifacts(id: string, artifactRefs: string[]): FreelanceJob {
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT * FROM freelance_jobs WHERE id=?").get(id) as any;
    if (!row) throw new Error("freelance job not found");
    return transitionFreelanceJob(id, parseRow(row).status, { artifactRefs });
  });
}

export function reconcileFreelancePayment(id: string, paymentRef: string): FreelanceJob {
  if (!/^[A-Za-z0-9:_-]{1,240}$/.test(paymentRef)) throw new Error("payment reference is invalid");
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT * FROM freelance_jobs WHERE id=?").get(id) as any;
    if (!row) throw new Error(`freelance job not found: ${id}`);
    const current = parseRow(row);
    if (current.status !== "paid") throw new Error("a job must be paid before reconciliation");
    if (current.reconciliationStatus === "reconciled" && current.paymentRef === paymentRef) return current;
    if (current.paymentRef && current.paymentRef !== paymentRef) throw new Error("job payment reference conflicts with the existing reference");
    const externalRef = `freelance:${paymentRef}`;
    const existing = db.prepare("SELECT amount_micros, source, unit, currency, note FROM earns WHERE external_ref=?").get(externalRef) as { amount_micros: number; source: string; unit: string; currency: string; note: string } | undefined;
    if (existing && (existing.note !== `freelance job:${id} payment` || existing.amount_micros !== current.amountMicros || existing.source !== "freelance" || existing.unit !== "freelance" || existing.currency !== current.currency)) throw new Error("payment reference is already reconciled to another ledger entry");
    if (!existing) insertEarn(db, "freelance", current.amountMicros, `freelance job:${id} payment`, "freelance", externalRef, current.currency);
    const updatedAt = new Date().toISOString();
    db.prepare("UPDATE freelance_jobs SET payment_ref=?, reconciliation_status='reconciled', updated_at=? WHERE id=?").run(paymentRef, updatedAt, id);
    const next = { ...current, paymentRef, reconciliationStatus: "reconciled" as const, updatedAt };
    event(db, next, "freelance_payment_reconciled", { jobId: id, paymentRef }, `freelance:reconcile:${id}:${paymentRef}`);
    return next;
  });
}
