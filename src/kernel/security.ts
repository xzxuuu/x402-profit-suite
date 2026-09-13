import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import type { SecurityTarget } from "./types.js";

const SAFE_METHODS = new Set(["code-review", "read-only-recon", "http-get", "public-source-review"]);

function text(name: string, value: string, max: number): string {
  if (!value || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`${name} is invalid`);
  return value;
}

function parseRow(row: any): SecurityTarget {
  return { id: row.id, program: row.program, owner: row.owner, inScope: JSON.parse(row.in_scope_json) as string[], outOfScope: JSON.parse(row.out_scope_json) as string[], allowedMethods: JSON.parse(row.allowed_methods_json) as string[], rateLimitPerMinute: row.rate_limit_per_minute, disclosureChannel: row.disclosure_channel, authorizationEvidence: row.authorization_evidence, authorizationExpiresAt: row.authorization_expires_at, status: row.status };
}

export interface RegisterSecurityTargetInput {
  id?: string;
  program: string;
  owner: string;
  inScope: string[];
  outOfScope: string[];
  allowedMethods: string[];
  rateLimitPerMinute: number;
  disclosureChannel: string;
  authorizationEvidence: string;
  authorizationExpiresAt: string;
}

export function registerSecurityTarget(input: RegisterSecurityTargetInput): SecurityTarget {
  if (input.id && !/^[A-Za-z0-9:_-]{1,120}$/.test(input.id)) throw new Error("security target id is invalid");
  const program = text("program", input.program, 240);
  const owner = text("owner", input.owner, 240);
  if (!Array.isArray(input.inScope) || input.inScope.length < 1 || input.inScope.length > 100 || input.inScope.some((value) => typeof value !== "string" || !value || value.length > 500)) throw new Error("in-scope rules are invalid");
  if (!Array.isArray(input.outOfScope) || input.outOfScope.length > 100 || input.outOfScope.some((value) => typeof value !== "string" || !value || value.length > 500)) throw new Error("out-of-scope rules are invalid");
  if (!Array.isArray(input.allowedMethods) || input.allowedMethods.length < 1 || input.allowedMethods.some((value) => !SAFE_METHODS.has(value))) throw new Error("security methods are not allowed");
  if (!Number.isSafeInteger(input.rateLimitPerMinute) || input.rateLimitPerMinute < 1 || input.rateLimitPerMinute > 600) throw new Error("security rate limit is invalid");
  const disclosureChannel = text("disclosureChannel", input.disclosureChannel, 500);
  const authorizationEvidence = text("authorizationEvidence", input.authorizationEvidence, 2_000);
  const expiry = Date.parse(input.authorizationExpiresAt);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new Error("authorization has expired");
  if (expiry > Date.now() + 366 * 86_400_000) throw new Error("authorization expiry is too far in the future");
  const now = new Date().toISOString();
  const target: SecurityTarget = { id: input.id ?? `target-${crypto.randomUUID()}`, program, owner, inScope: input.inScope, outOfScope: input.outOfScope, allowedMethods: input.allowedMethods, rateLimitPerMinute: input.rateLimitPerMinute, disclosureChannel, authorizationEvidence, authorizationExpiresAt: new Date(expiry).toISOString(), status: "active" };
  return withWriteTransaction((db) => {
    db.prepare("INSERT INTO security_targets(id, program, owner, in_scope_json, out_scope_json, allowed_methods_json, rate_limit_per_minute, disclosure_channel, authorization_evidence, authorization_expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(target.id, target.program, target.owner, JSON.stringify(target.inScope), JSON.stringify(target.outOfScope), JSON.stringify(target.allowedMethods), target.rateLimitPerMinute, target.disclosureChannel, target.authorizationEvidence, target.authorizationExpiresAt, target.status);
    db.prepare("INSERT INTO events(id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at) VALUES (?, 'security', 'owner', 'security_target_registered', ?, 'completed', ?, ?, ?)").run(`event-target-${crypto.randomUUID()}`, `security-target:${target.id}`, JSON.stringify({ targetId: target.id, program: target.program }), JSON.stringify([target.authorizationEvidence]), now);
    return target;
  });
}

export function listSecurityTargets(status?: SecurityTarget["status"]): SecurityTarget[] {
  if (status && !["active", "expired", "paused"].includes(status)) throw new Error("security target status is invalid");
  const rows = (status ? getDatabase().prepare("SELECT * FROM security_targets WHERE status=? ORDER BY authorization_expires_at").all(status) : getDatabase().prepare("SELECT * FROM security_targets ORDER BY authorization_expires_at").all()) as any[];
  return rows.map(parseRow);
}

export function getSecurityTarget(id: string): SecurityTarget | undefined {
  const row = getDatabase().prepare("SELECT * FROM security_targets WHERE id=?").get(id) as any;
  return row ? parseRow(row) : undefined;
}

export function assertAuthorizedTarget(id: string, scope: string, method: string): SecurityTarget {
  const target = getSecurityTarget(id);
  if (!target || target.status !== "active") throw new Error("security target is not active");
  if (Date.parse(target.authorizationExpiresAt) <= Date.now()) throw new Error("security authorization has expired");
  if (!target.inScope.includes(scope)) throw new Error("target is outside the exact authorized scope");
  if (!target.allowedMethods.includes(method)) throw new Error("method is outside the authorized methods");
  if (target.outOfScope.includes(scope)) throw new Error("target is explicitly out of scope");
  return target;
}

export function setSecurityTargetStatus(id: string, status: "paused" | "active"): SecurityTarget {
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT * FROM security_targets WHERE id=?").get(id) as any;
    if (!row) throw new Error(`security target not found: ${id}`);
    const target = parseRow(row);
    if (status === "active" && Date.parse(target.authorizationExpiresAt) <= Date.now()) throw new Error("cannot activate expired authorization");
    db.prepare("UPDATE security_targets SET status=? WHERE id=?").run(status, id);
    return { ...target, status };
  });
}
