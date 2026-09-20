import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import { assertUnitId } from "./units.js";
import type { UnitManifest, UnitStatus } from "./types.js";

const UNIT_STATUSES = new Set<UnitStatus>(["active", "incubating", "paused", "archived", "killed"]);

function parseRow(row: any): UnitManifest {
  const id = assertUnitId(row.id);
  if (!UNIT_STATUSES.has(row.status)) throw new Error(`stored unit status is invalid for ${id}`);
  return {
    id,
    name: row.name,
    mandate: row.mandate,
    status: row.status,
    defaultRisk: row.default_risk,
    capabilities: JSON.parse(row.capabilities_json) as string[],
    budgetMicros: row.budget_micros,
    killCriteria: row.kill_criteria,
    policyVersion: row.policy_version,
  };
}
export function listUnitStates(): UnitManifest[] {
  const rows = getDatabase().prepare("SELECT id, name, mandate, status, default_risk, capabilities_json, budget_micros, kill_criteria, policy_version FROM units ORDER BY id").all();
  return rows.map(parseRow);
}

export function getUnitState(rawId: string): UnitManifest {
  const id = assertUnitId(rawId);
  const row = getDatabase().prepare("SELECT id, name, mandate, status, default_risk, capabilities_json, budget_micros, kill_criteria, policy_version FROM units WHERE id=?").get(id);
  if (!row) throw new Error(`unit not found: ${id}`);
  return parseRow(row);
}

export function assertUnitOperational(rawId: string): UnitManifest {
  const unit = getUnitState(rawId);
  if (unit.status === "paused" || unit.status === "archived" || unit.status === "killed") throw new Error(`unit ${unit.id} is ${unit.status}`);
  return unit;
}

export function setUnitStatus(rawId: string, status: UnitStatus, reason = "operator status change"): UnitManifest {
  const id = assertUnitId(rawId);
  if (!UNIT_STATUSES.has(status)) throw new Error("unit status is invalid");
  if (!reason || reason.length > 1_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(reason)) throw new Error("unit status reason is invalid");
  if (id === "kernel" && status !== "active") throw new Error("kernel unit cannot be paused, archived, incubated, or killed");
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT id, name, mandate, status, default_risk, capabilities_json, budget_micros, kill_criteria, policy_version FROM units WHERE id=?").get(id);
    if (!row) throw new Error(`unit not found: ${id}`);
    const current = parseRow(row);
    if (current.status === status) return current;
    const updatedAt = new Date().toISOString();
    const updated = db.prepare("UPDATE units SET status=?, updated_at=? WHERE id=? AND status=?").run(status, updatedAt, id, current.status);
    if (updated.changes !== 1) throw new Error("unit status changed while updating");
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, ?, 'owner', 'unit_status_changed', ?, 'completed', ?, '[]', ?)").run(
      `event-unit-status-${crypto.randomUUID()}`, id, `unit-status:${id}:${crypto.randomUUID()}`, JSON.stringify({ unitId: id, from: current.status, to: status, reason }), updatedAt,
    );
    return { ...current, status };
  });
}
