import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";

export interface JobLock {
  name: string;
  owner: string;
  acquiredAt: string;
  expiresAt: string;
}

const MAX_TTL_MS = 15 * 60 * 1000;

function validName(name: string): void {
  if (!/^[a-z][a-z0-9:_-]{0,127}$/.test(name)) throw new Error("job lock name is invalid");
}

export function acquireJobLock(name: string, ttlMs = 60_000, owner = `job-${crypto.randomUUID()}`): JobLock {
  validName(name);
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > MAX_TTL_MS) throw new Error("job lock TTL is invalid");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(owner)) throw new Error("job lock owner is invalid");
  const acquiredAt = new Date();
  const expiresAt = new Date(acquiredAt.getTime() + ttlMs);
  return withWriteTransaction((db) => {
    db.prepare("DELETE FROM job_locks WHERE name=? AND expires_at <= ?").run(name, acquiredAt.toISOString());
    const current = db.prepare("SELECT owner, expires_at FROM job_locks WHERE name=?").get(name) as { owner: string; expires_at: string } | undefined;
    if (current) throw new Error(`job lock is already held: ${name}`);
    db.prepare("INSERT INTO job_locks(name, owner, acquired_at, expires_at) VALUES (?, ?, ?, ?)").run(name, owner, acquiredAt.toISOString(), expiresAt.toISOString());
    return { name, owner, acquiredAt: acquiredAt.toISOString(), expiresAt: expiresAt.toISOString() };
  });
}

export function releaseJobLock(lock: JobLock): void {
  validName(lock.name);
  withWriteTransaction((db) => {
    db.prepare("DELETE FROM job_locks WHERE name=? AND owner=?").run(lock.name, lock.owner);
  });
}

export async function withJobLock<T>(name: string, work: () => Promise<T> | T, ttlMs = 60_000): Promise<T> {
  const lock = acquireJobLock(name, ttlMs);
  try {
    return await work();
  } finally {
    releaseJobLock(lock);
  }
}

export function listJobLocks(): JobLock[] {
  const rows = getDatabase().prepare("SELECT name, owner, acquired_at, expires_at FROM job_locks ORDER BY name").all() as { name: string; owner: string; acquired_at: string; expires_at: string }[];
  return rows.map((row) => ({ name: row.name, owner: row.owner, acquiredAt: row.acquired_at, expiresAt: row.expires_at }));
}
