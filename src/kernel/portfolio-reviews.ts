import crypto from "node:crypto";
import { getDatabase, withWriteTransaction, type SqlDatabase } from "./database.js";
import { assertUnitId } from "./units.js";
import type { UnitId } from "./types.js";

export const PORTFOLIO_DECISIONS = ["continue", "increase_attention", "harvest", "pause_candidate", "close_candidate"] as const;
export type PortfolioDecision = (typeof PORTFOLIO_DECISIONS)[number];
export const REVIEW_OUTCOMES = ["achieved", "missed", "superseded"] as const;
export type ReviewOutcomeStatus = (typeof REVIEW_OUTCOMES)[number];

export interface ReviewOutcome {
  id: string;
  reviewId: string;
  outcome: ReviewOutcomeStatus;
  note: string;
  evidenceRefs: string[];
  createdAt: string;
}

export interface UnitReviewEvidence {
  earnRecords: number;
  completedProposals: number;
  activeArtifacts: number;
  openWork: number;
  successfulRequests: number;
}

export interface UnitReview {
  id: string;
  unitId: UnitId;
  period: string;
  decision: PortfolioDecision;
  thesis: string;
  milestone: string;
  rationale: string;
  evidence: UnitReviewEvidence;
  nextReviewAt: string;
  createdAt: string;
  outcome: ReviewOutcome | null;
}

export interface RecordUnitReviewInput {
  unitId: string;
  period: string;
  decision: PortfolioDecision;
  thesis: string;
  milestone: string;
  rationale: string;
  nextReviewAt: string;
}

const DECISIONS = new Set<string>(PORTFOLIO_DECISIONS);
const OUTCOMES = new Set<string>(REVIEW_OUTCOMES);

function bounded(name: string, value: string, max: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(normalized)) throw new Error(`${name} is invalid`);
  return normalized;
}

function parseRow(row: any): UnitReview {
  const evidence = JSON.parse(row.evidence_json) as UnitReviewEvidence;
  return {
    id: row.id,
    unitId: assertUnitId(row.unit_id),
    period: row.period,
    decision: row.decision,
    thesis: row.thesis,
    milestone: row.milestone,
    rationale: row.rationale,
    evidence,
    nextReviewAt: row.next_review_at,
    createdAt: row.created_at,
    outcome: row.outcome_id ? {
      id: row.outcome_id,
      reviewId: row.id,
      outcome: row.outcome_status,
      note: row.outcome_note,
      evidenceRefs: JSON.parse(row.outcome_evidence_json),
      createdAt: row.outcome_created_at,
    } : null,
  };
}

const REVIEW_SELECT = `
  SELECT unit_reviews.*,
    unit_review_outcomes.id AS outcome_id,
    unit_review_outcomes.outcome AS outcome_status,
    unit_review_outcomes.note AS outcome_note,
    unit_review_outcomes.evidence_json AS outcome_evidence_json,
    unit_review_outcomes.created_at AS outcome_created_at
  FROM unit_reviews
  LEFT JOIN unit_review_outcomes ON unit_review_outcomes.review_id=unit_reviews.id
`;

export function evidenceForUnit(db: SqlDatabase, unitId: UnitId): UnitReviewEvidence {
  const count = (sql: string, ...params: unknown[]): number => (db.prepare(sql).get(...params) as { count: number }).count;
  return {
    earnRecords: count("SELECT COUNT(*) AS count FROM earns WHERE unit=?", unitId),
    completedProposals: count("SELECT COUNT(*) AS count FROM proposals WHERE unit_id=? AND status='completed'", unitId),
    activeArtifacts: count("SELECT COUNT(*) AS count FROM artifacts WHERE unit_id=? AND retention='active'", unitId),
    openWork: unitId === "freelance" ? count("SELECT COUNT(*) AS count FROM freelance_jobs WHERE status <> 'closed'") : 0,
    successfulRequests: unitId === "payments" ? count("SELECT COUNT(*) AS count FROM meter_events WHERE ok=1") : 0,
  };
}

export function listUnitReviews(unitId?: string, db: SqlDatabase = getDatabase()): UnitReview[] {
  const id = unitId === undefined ? undefined : assertUnitId(unitId);
  const rows = id
    ? db.prepare(REVIEW_SELECT + " WHERE unit_reviews.unit_id=? ORDER BY unit_reviews.created_at DESC, unit_reviews.id DESC").all(id)
    : db.prepare(REVIEW_SELECT + " ORDER BY unit_reviews.created_at DESC, unit_reviews.id DESC").all();
  return rows.map(parseRow);
}

export function latestUnitReviews(db: SqlDatabase = getDatabase()): Map<UnitId, UnitReview> {
  const rows = db.prepare(REVIEW_SELECT + `
    WHERE unit_reviews.id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY unit_id ORDER BY created_at DESC, id DESC) AS position
        FROM unit_reviews
      ) WHERE position=1
    ) ORDER BY unit_reviews.unit_id
  `).all();
  return new Map(rows.map((row: any) => {
    const review = parseRow(row);
    return [review.unitId, review];
  }));
}

export function recordUnitReview(input: RecordUnitReviewInput, now = new Date()): UnitReview {
  const unitId = assertUnitId(input.unitId);
  if (!/^\d{4}-Q[1-4]$/.test(input.period)) throw new Error("review period must use YYYY-Q1 through YYYY-Q4");
  if (!DECISIONS.has(input.decision)) throw new Error("portfolio decision is invalid");
  const thesis = bounded("review thesis", input.thesis, 1_000);
  const milestone = bounded("review milestone", input.milestone, 1_000);
  const rationale = bounded("review rationale", input.rationale, 2_000);
  const nextTime = Date.parse(input.nextReviewAt);
  if (!Number.isFinite(nextTime)) throw new Error("next review date is invalid");
  if (nextTime <= now.getTime()) throw new Error("next review date must be in the future");
  const nextReviewAt = new Date(nextTime).toISOString();

  return withWriteTransaction((db) => {
    const existing = db.prepare(REVIEW_SELECT + " WHERE unit_reviews.unit_id=? AND unit_reviews.period=?").get(unitId, input.period);
    if (existing) {
      const review = parseRow(existing);
      if (review.decision === input.decision && review.thesis === thesis && review.milestone === milestone && review.rationale === rationale && review.nextReviewAt === nextReviewAt) return review;
      throw new Error(`a different review already exists for ${unitId} ${input.period}`);
    }
    const createdAt = now.toISOString();
    const review: UnitReview = {
      id: `review-${crypto.randomUUID()}`,
      unitId,
      period: input.period,
      decision: input.decision,
      thesis,
      milestone,
      rationale,
      evidence: evidenceForUnit(db, unitId),
      nextReviewAt,
      createdAt,
      outcome: null,
    };
    db.prepare(`
      INSERT INTO unit_reviews(id, unit_id, period, decision, thesis, milestone, rationale, evidence_json, next_review_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(review.id, review.unitId, review.period, review.decision, review.thesis, review.milestone, review.rationale, JSON.stringify(review.evidence), review.nextReviewAt, review.createdAt);
    db.prepare(`
      INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at)
      VALUES (?, ?, 'owner', 'unit_portfolio_reviewed', ?, 'completed', ?, '[]', ?)
    `).run(
      `event-unit-review-${crypto.randomUUID()}`,
      review.unitId,
      `unit-review:${review.unitId}:${review.period}`,
      JSON.stringify({ reviewId: review.id, period: review.period, decision: review.decision, nextReviewAt: review.nextReviewAt }),
      review.createdAt,
    );
    return review;
  });
}

function normalizeEvidenceRefs(values: string[]): string[] {
  if (!Array.isArray(values) || values.length > 20) throw new Error("outcome evidence references are invalid");
  const refs = values.map((value) => bounded("outcome evidence reference", value, 240));
  if (new Set(refs).size !== refs.length) throw new Error("outcome evidence references must be unique");
  return refs;
}

export function recordReviewOutcome(reviewId: string, outcome: ReviewOutcomeStatus, noteInput: string, evidenceInput: string[], now = new Date()): ReviewOutcome {
  const id = bounded("review id", reviewId, 160);
  if (!OUTCOMES.has(outcome)) throw new Error("review outcome is invalid");
  const note = bounded("review outcome note", noteInput, 2_000);
  const evidenceRefs = normalizeEvidenceRefs(evidenceInput);
  if (outcome === "achieved" && evidenceRefs.length === 0) throw new Error("achieved outcomes require at least one evidence reference");
  const createdAt = now.toISOString();

  return withWriteTransaction((db) => {
    const review = db.prepare("SELECT id, unit_id FROM unit_reviews WHERE id=?").get(id) as { id: string; unit_id: UnitId } | undefined;
    if (!review) throw new Error(`portfolio review not found: ${id}`);
    const existing = db.prepare("SELECT * FROM unit_review_outcomes WHERE review_id=?").get(id) as any;
    if (existing) {
      const recorded: ReviewOutcome = {
        id: existing.id,
        reviewId: existing.review_id,
        outcome: existing.outcome,
        note: existing.note,
        evidenceRefs: JSON.parse(existing.evidence_json),
        createdAt: existing.created_at,
      };
      if (recorded.outcome === outcome && recorded.note === note && JSON.stringify(recorded.evidenceRefs) === JSON.stringify(evidenceRefs)) return recorded;
      throw new Error(`a different outcome already exists for review ${id}`);
    }
    const recorded: ReviewOutcome = {
      id: `review-outcome-${crypto.randomUUID()}`,
      reviewId: id,
      outcome,
      note,
      evidenceRefs,
      createdAt,
    };
    db.prepare("INSERT INTO unit_review_outcomes(id, review_id, outcome, note, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      recorded.id, recorded.reviewId, recorded.outcome, recorded.note, JSON.stringify(recorded.evidenceRefs), recorded.createdAt,
    );
    db.prepare(`
      INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at)
      VALUES (?, ?, 'owner', 'unit_review_outcome_recorded', ?, 'completed', ?, ?, ?)
    `).run(
      `event-review-outcome-${crypto.randomUUID()}`,
      review.unit_id,
      `unit-review-outcome:${recorded.reviewId}`,
      JSON.stringify({ reviewId: recorded.reviewId, outcome: recorded.outcome }),
      JSON.stringify(recorded.evidenceRefs),
      recorded.createdAt,
    );
    return recorded;
  });
}
