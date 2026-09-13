import { createHash } from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import type { SourceSnapshot } from "./types.js";

export function putSourceSnapshot(source: string, data: Record<string, unknown>, schemaVersion = "1"): SourceSnapshot {
  if (!/^[A-Za-z0-9:_./-]{1,240}$/.test(source) || !/^[A-Za-z0-9._-]{1,80}$/.test(schemaVersion)) throw new Error("source snapshot metadata is invalid");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("source snapshot data must be an object");
  const retrievedAt = new Date().toISOString();
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json, "utf8") > 512 * 1024) throw new Error("source snapshot is too large");
  const snapshot: SourceSnapshot = {
    id: `snapshot-${createHash("sha256").update(source).update("\0").update(json).digest("hex").slice(0, 32)}`,
    source,
    retrievedAt,
    schemaVersion,
    sha256: createHash("sha256").update(json).digest("hex"),
    freshness: "fresh",
    data,
  };
  withWriteTransaction((db) => db.prepare("INSERT OR IGNORE INTO source_snapshots(id, source, retrieved_at, schema_version, sha256, freshness, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    snapshot.id, snapshot.source, snapshot.retrievedAt, snapshot.schemaVersion, snapshot.sha256, snapshot.freshness, JSON.stringify(snapshot.data),
  ));
  return snapshot;
}

export function listSnapshots(source?: string): SourceSnapshot[] {
  const rows = (source
    ? getDatabase().prepare("SELECT * FROM source_snapshots WHERE source=? ORDER BY retrieved_at DESC").all(source)
    : getDatabase().prepare("SELECT * FROM source_snapshots ORDER BY retrieved_at DESC").all()) as { id: string; source: string; retrieved_at: string; schema_version: string; sha256: string; freshness: SourceSnapshot["freshness"]; data_json: string }[];
  return rows.map((row) => ({ id: row.id, source: row.source, retrievedAt: row.retrieved_at, schemaVersion: row.schema_version, sha256: row.sha256, freshness: row.freshness, data: JSON.parse(row.data_json) as Record<string, unknown> }));
}
