import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDatabase, withWriteTransaction } from "./database.js";
import { executeApprovedProposal } from "./proposals.js";
import { assertConnectorUse, connector } from "./connectors.js";
import type { Artifact, Proposal, UnitId } from "./types.js";

const ARTIFACT_ROOT = path.resolve(process.env.HOLDCO_ARTIFACT_DIR ?? path.join(process.cwd(), "data", "artifacts"));
const MAX_ARTIFACT_BYTES = 512 * 1024;

function safeId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function createArtifact(unitId: UnitId, kind: string, content: string, schemaVersion = "1", metadata: Record<string, unknown> = {}, extension: "json" | "html" = "json"): Artifact {
  if (!/^[a-z][a-z0-9_-]{1,63}$/.test(kind)) throw new Error("artifact kind is invalid");
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_ARTIFACT_BYTES) throw new Error("artifact is too large");
  mkdirSync(ARTIFACT_ROOT, { recursive: true });
  const id = safeId("artifact");
  const file = path.join(ARTIFACT_ROOT, `${id}.${extension}`);
  const temp = `${file}.tmp`;
  try {
    writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
    renameSync(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch {}
    throw error;
  }
  const sha256 = createHash("sha256").update(content).digest("hex");
  const artifact: Artifact = {
    id,
    unitId,
    kind,
    path: path.relative(process.cwd(), file),
    sha256,
    schemaVersion,
    createdAt: new Date().toISOString(),
    retention: "active",
    metadata,
  };
  try {
    withWriteTransaction((db) => {
      db.prepare("INSERT INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        artifact.id, artifact.unitId, artifact.kind, artifact.path, artifact.sha256, artifact.schemaVersion, artifact.createdAt, artifact.retention, JSON.stringify(artifact.metadata),
      );
    });
  } catch (error) {
    try { unlinkSync(file); } catch {}
    throw error;
  }
  return artifact;
}

/** Index an existing reviewed file without changing its bytes. */
export function registerArtifactFile(unitId: UnitId, kind: string, filename: string, schemaVersion = "legacy-v1", metadata: Record<string, unknown> = {}): Artifact {
  if (!/^[a-z][a-z0-9_-]{1,63}$/.test(kind)) throw new Error("artifact kind is invalid");
  const root = realpathSync(process.cwd());
  const file = realpathSync(path.resolve(filename));
  const allowedRoots = [path.join(root, "examples"), path.join(root, "data", "artifacts"), path.join(root, "data", "archive")].map((value) => { try { return realpathSync(value); } catch { return value; } });
  if (!allowedRoots.some((allowed) => file === allowed || file.startsWith(`${allowed}${path.sep}`))) throw new Error("artifact file is outside the evidence roots");
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > MAX_ARTIFACT_BYTES) throw new Error("artifact file is invalid or too large");
  const content = readFileSync(file);
  const sha256 = createHash("sha256").update(content).digest("hex");
  const artifact: Artifact = { id: `artifact-file-${sha256}`, unitId, kind, path: path.relative(root, file), sha256, schemaVersion, createdAt: new Date(stat.mtimeMs).toISOString(), retention: "active", metadata };
  withWriteTransaction((db) => db.prepare("INSERT OR IGNORE INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(artifact.id, artifact.unitId, artifact.kind, artifact.path, artifact.sha256, artifact.schemaVersion, artifact.createdAt, artifact.retention, JSON.stringify(artifact.metadata)));
  return artifact;
}

export function listArtifacts(unitId?: UnitId): Artifact[] {
  const rows = (unitId
    ? getDatabase().prepare("SELECT * FROM artifacts WHERE unit_id=? ORDER BY created_at DESC").all(unitId)
    : getDatabase().prepare("SELECT * FROM artifacts ORDER BY created_at DESC").all()) as {
      id: string; unit_id: UnitId; kind: string; path: string; sha256: string; schema_version: string; created_at: string; retention: Artifact["retention"]; metadata_json: string;
    }[];
  return rows.map((row) => ({ id: row.id, unitId: row.unit_id, kind: row.kind, path: row.path, sha256: row.sha256, schemaVersion: row.schema_version, createdAt: row.created_at, retention: row.retention, metadata: JSON.parse(row.metadata_json) as Record<string, unknown> }));
}

export async function executeLocalProposal(id: string, actor = "owner", expectedHash?: string, idempotencyKey?: string) {
  return executeApprovedProposal(id, async (proposal: Proposal) => {
    if (["publish_post", "submit_bounty"].includes(proposal.actionType)) throw new Error("external connector is not configured");
    if (["financial_trade", "transfer_funds", "yield_deposit"].includes(proposal.actionType) || proposal.riskClass === "financial") throw new Error("financial execution is disabled");
    if (["create_artifact", "generate_report", "prepare_freelance_proposal", "draft_post", "create_disclosure", "paper_trade"].includes(proposal.actionType)) {
      const localConnector = connector("local-artifact");
      assertConnectorUse(localConnector, "workspace-artifacts", proposal.riskClass, true, proposal.idempotencyKey);
      const content = JSON.stringify({ schemaVersion: "proposal-result-v1", proposalId: proposal.id, unitId: proposal.unitId, actionType: proposal.actionType, target: proposal.target, payload: proposal.payload, generatedAt: new Date().toISOString() }, null, 2);
      const artifact = createArtifact(proposal.unitId, proposal.actionType, content, "proposal-result-v1", { proposalId: proposal.id, proposalHash: proposal.proposalHash });
      return { receipt: { kind: "local_artifact", artifactId: artifact.id, sha256: artifact.sha256, path: artifact.path } };
    }
    if (proposal.actionType === "read_snapshot" || proposal.actionType === "quote_treasury" || proposal.actionType === "reconcile_settlement") {
      return { receipt: { kind: "read_only", proposalId: proposal.id } };
    }
    throw new Error(`no connector for action ${proposal.actionType}`);
  }, actor, expectedHash, idempotencyKey);
}
