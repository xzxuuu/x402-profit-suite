import type Database from "better-sqlite3";
import { getDatabase } from "./database.js";
import type { Artifact, UnitId } from "./types.js";

export interface ArtifactSummary {
  unitId: UnitId;
  kind: string;
  sha256: string;
  schemaVersion: string;
  createdAt: string;
  retention: Artifact["retention"];
}

/**
 * Project reviewable artifact identity without paths, arbitrary metadata,
 * internal IDs, or file contents. The stored hash is not a live byte check.
 */
export function listArtifactSummaries(limit = 20, db: Database.Database = getDatabase()): ArtifactSummary[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("artifact summary limit must be an integer from 1 to 50");
  const sql = "SELECT unit_id AS unitId, substr(kind, 1, 64) AS kind, substr(sha256, 1, 64) AS sha256, substr(schema_version, 1, 80) AS schemaVersion, created_at AS createdAt, retention FROM artifacts ORDER BY created_at DESC, id DESC LIMIT ?";
  return db.prepare(sql).all(limit) as ArtifactSummary[];
}
