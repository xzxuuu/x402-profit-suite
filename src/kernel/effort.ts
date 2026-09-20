import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { withWriteTransaction } from "./database.js";
import { assertUnitId } from "./units.js";
import type { UnitId, UnitStatus } from "./types.js";

export const EFFORT_CATEGORIES = ["build", "operations", "research", "sales", "governance", "maintenance"] as const;
export type EffortCategory = typeof EFFORT_CATEGORIES[number];

export interface UnitEffortEntry {
  id: string;
  unitId: UnitId;
  workDate: string;
  minutes: number;
  category: EffortCategory;
  idempotencyKey: string;
  reversesEntryId: string | null;
  voided: boolean;
  createdAt: string;
}

export interface RecordEffortInput {
  unitId: string;
  workDate: string;
  minutes: number;
  category: EffortCategory;
  idempotencyKey: string;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseRow(row: any): UnitEffortEntry {
  return {
    id: row.id,
    unitId: assertUnitId(row.unit_id),
    workDate: row.work_date,
    minutes: row.minutes,
    category: row.category,
    idempotencyKey: row.idempotency_key,
    reversesEntryId: row.reverses_entry_id ?? null,
    voided: Boolean(row.voided),
    createdAt: row.created_at,
  };
}

export function recordEffort(input: RecordEffortInput, now = new Date()): {entry: UnitEffortEntry; inserted: boolean} {
  const unitId = assertUnitId(input.unitId);
  if (!validDate(input.workDate)) throw new Error("work date must be a valid YYYY-MM-DD calendar date");
  if (!Number.isSafeInteger(input.minutes) || input.minutes < 1 || input.minutes > 1440) throw new Error("effort minutes must be an integer from 1 to 1440");
  if (!EFFORT_CATEGORIES.includes(input.category)) throw new Error("effort category is invalid");
  if (!/^[A-Za-z0-9:_-]{1,120}$/.test(input.idempotencyKey)) throw new Error("effort idempotency key is invalid");
  if (!Number.isFinite(now.getTime())) throw new Error("effort creation time is invalid");
  if (input.workDate > now.toISOString().slice(0, 10)) throw new Error("work date cannot be in the future");

  return withWriteTransaction((db) => {
    const prior = db.prepare("SELECT * FROM unit_effort WHERE idempotency_key=?").get(input.idempotencyKey) as any;
    if (prior) {
      const entry = parseRow(prior);
      if (entry.unitId === unitId && entry.workDate === input.workDate && entry.minutes === input.minutes && entry.category === input.category && !entry.reversesEntryId) return {entry, inserted: false};
      throw new Error("effort idempotency key already belongs to a different entry");
    }
    const logged = db.prepare("SELECT COALESCE(SUM(e.minutes), 0) AS minutes FROM unit_effort e WHERE e.work_date=? AND e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM unit_effort v WHERE v.reverses_entry_id=e.id)").get(input.workDate) as {minutes: number};
    if (logged.minutes + input.minutes > 1440) throw new Error("owner effort cannot exceed 1440 active minutes across all units per work date");
    const createdAt = now.toISOString();
    const entry: UnitEffortEntry = {
      id: `effort-${crypto.randomUUID()}`, unitId, workDate: input.workDate,
      minutes: input.minutes, category: input.category, idempotencyKey: input.idempotencyKey, reversesEntryId: null, voided: false, createdAt,
    };
    db.prepare("INSERT INTO unit_effort(id, unit_id, work_date, minutes, category, idempotency_key, reverses_entry_id, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)").run(
      entry.id, entry.unitId, entry.workDate, entry.minutes, entry.category, entry.idempotencyKey, entry.createdAt,
    );
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, 'owner', 'unit_effort_recorded', ?, 'completed', ?, '[]', ?)").run(
      `event-${entry.id}`, entry.unitId, `unit-effort:${entry.idempotencyKey}`,
      JSON.stringify({ unitId: entry.unitId, workDate: entry.workDate, minutes: entry.minutes, category: entry.category }), entry.createdAt,
    );
    return {entry, inserted: true};
  });
}

/** Retract an erroneous time entry by appending a linked row; history stays intact. */
export function voidEffort(entryId: string, idempotencyKey: string, now = new Date()): {entry: UnitEffortEntry; inserted: boolean} {
  if (!/^effort-[0-9a-f-]{36}$/.test(entryId)) throw new Error("effort entry ID is invalid");
  if (!/^[A-Za-z0-9:_-]{1,120}$/.test(idempotencyKey)) throw new Error("effort idempotency key is invalid");
  if (!Number.isFinite(now.getTime())) throw new Error("effort creation time is invalid");
  return withWriteTransaction(db => {
    const existing = db.prepare("SELECT *, 0 AS voided FROM unit_effort WHERE idempotency_key=?").get(idempotencyKey) as any;
    if (existing) {
      const entry = parseRow(existing);
      if (entry.reversesEntryId === entryId) return {entry, inserted: false};
      throw new Error("effort idempotency key already belongs to a different action");
    }
    const source = db.prepare("SELECT * FROM unit_effort WHERE id=? AND reverses_entry_id IS NULL").get(entryId) as any;
    if (!source) throw new Error("active effort entry not found");
    if (db.prepare("SELECT id FROM unit_effort WHERE reverses_entry_id=?").get(entryId)) throw new Error("effort entry has already been voided");
    const createdAt = now.toISOString();
    const entry: UnitEffortEntry = {
      id: `effort-${crypto.randomUUID()}`, unitId: assertUnitId(source.unit_id), workDate: source.work_date,
      minutes: source.minutes, category: source.category, idempotencyKey, reversesEntryId: entryId, voided: false, createdAt,
    };
    db.prepare("INSERT INTO unit_effort(id, unit_id, work_date, minutes, category, idempotency_key, reverses_entry_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      entry.id, entry.unitId, entry.workDate, entry.minutes, entry.category, idempotencyKey, entryId, createdAt,
    );
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, 'owner', 'unit_effort_voided', ?, 'completed', ?, '[]', ?)").run(
      `event-${entry.id}`, entry.unitId, `unit-effort:${idempotencyKey}`,
      JSON.stringify({ unitId: entry.unitId, workDate: entry.workDate, minutes: entry.minutes, category: entry.category, reversedEntryId: entryId }), createdAt,
    );
    return {entry, inserted: true};
  });
}

export function listEffort(db: Database.Database, limit = 100): UnitEffortEntry[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error("effort list limit must be from 1 to 500");
  return (db.prepare("SELECT e.*, EXISTS(SELECT 1 FROM unit_effort v WHERE v.reverses_entry_id=e.id) AS voided FROM unit_effort e ORDER BY work_date DESC, created_at DESC, id DESC LIMIT ?").all(limit) as any[]).map(parseRow);
}

const WINDOW_DAYS = 30;
function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/** Read-only, content-free summary. Dates cover today plus the prior 29 UTC days. */
export function effortSnapshot(db: Database.Database, asOf = new Date()) {
  if (!Number.isFinite(asOf.getTime())) throw new Error("effort snapshot date is invalid");
  const today = asOf.toISOString().slice(0, 10);
  const since = addDays(new Date(`${today}T00:00:00.000Z`), -(WINDOW_DAYS - 1)).toISOString().slice(0, 10);
  const rows = db.prepare(`
    SELECT u.id AS unit_id, u.name AS unit_name, u.status AS unit_status,
      COUNT(e.id) AS entry_count, COALESCE(SUM(e.minutes), 0) AS minutes
    FROM units u LEFT JOIN unit_effort e
      ON e.unit_id=u.id AND e.work_date>=? AND e.work_date<=? AND e.reverses_entry_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM unit_effort v WHERE v.reverses_entry_id=e.id)
    GROUP BY u.id, u.name, u.status ORDER BY u.id
  `).all(since, today) as {unit_id: UnitId; unit_name: string; unit_status: UnitStatus; entry_count: number; minutes: number}[];
  return {
    windowDays: WINDOW_DAYS,
    since,
    through: today,
    totalEntries: rows.reduce((sum, row) => sum + row.entry_count, 0),
    totalMinutes: rows.reduce((sum, row) => sum + row.minutes, 0),
    units: rows.map(row => ({ unitId: row.unit_id, name: row.unit_name, status: row.unit_status, entries: row.entry_count, minutes: row.minutes })),
  };
}
