import type Database from "better-sqlite3";
import { getDatabase } from "./database.js";
import type { UnitId } from "./types.js";

export interface AuditEventSummary {
  unitId: UnitId;
  actor: string;
  action: string;
  outcome: string;
  createdAt: string;
}

/**
 * Return bounded audit metadata without exposing event payloads, evidence,
 * idempotency keys, or internal record identifiers.
 */
export function listAuditEvents(limit = 20, db: Database.Database = getDatabase()): AuditEventSummary[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("audit event limit must be an integer from 1 to 50");
  const sql = "SELECT unit_id AS unitId, substr(actor, 1, 80) AS actor, substr(action, 1, 120) AS action, substr(outcome, 1, 80) AS outcome, created_at AS createdAt FROM events ORDER BY created_at DESC, id DESC LIMIT ?";
  return db.prepare(sql).all(limit) as AuditEventSummary[];
}
