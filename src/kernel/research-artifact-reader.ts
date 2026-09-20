import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

const MAX_ARTIFACT_BYTES = 512 * 1024;
const ARTIFACT_ID = /^artifact-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RUN_ID = /^research-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type ResearchArtifactKind = "crypto_reference_brief" | "base_token_profile" | "pump_fun_mint_profile" | "local_security_review";
type ResearchArtifactUnit = "data" | "security";

export interface ExpectedResearchArtifact {
  id: string;
  runId: string;
  unitId: ResearchArtifactUnit;
  kind: ResearchArtifactKind;
  schemaVersion: string;
  sha256: string;
  createdAt: string;
  snapshotId: string;
  snapshotSha256: string;
}

export interface ResearchArtifactReaderOptions {
  /** The artifact root used by createArtifact; injectable for isolated tests. */
  artifactRoot?: string;
  /** The process cwd used when createArtifact stored its relative path. */
  cwd?: string;
}

interface ArtifactRow {
  id: string;
  unit_id: string;
  kind: string;
  path: string;
  sha256: string;
  schema_version: string;
  created_at: string;
  retention: string;
  metadata_json: string;
}

const ALLOWED_ARTIFACTS: Record<ResearchArtifactKind, { unitId: ResearchArtifactUnit; schemaVersions: readonly string[] }> = {
  crypto_reference_brief: { unitId: "data", schemaVersions: ["crypto-reference-v1"] },
  // v1/v2 reports remain readable; v3 adds the raw admin-slot observation.
  base_token_profile: { unitId: "data", schemaVersions: ["base-token-profile-v1", "base-token-profile-v2", "base-token-profile-v3"] },
  pump_fun_mint_profile: { unitId: "data", schemaVersions: ["pumpfun-mint-profile-v1"] },
  local_security_review: { unitId: "security", schemaVersions: ["local-security-review-v1"] },
};

function fail(message: string): never {
  throw new Error(`research artifact verification failed: ${message}`);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateExpected(expected: ExpectedResearchArtifact): void {
  if (!expected || !isPlainRecord(expected)) fail("expected artifact reference is invalid");
  if (!ARTIFACT_ID.test(expected.id)) fail("artifact id is invalid");
  if (!RUN_ID.test(expected.runId)) fail("run id is invalid");
  if (!Object.hasOwn(ALLOWED_ARTIFACTS, expected.kind)) fail("research artifact kind, unit, or schema is not allowlisted");
  const allowed = ALLOWED_ARTIFACTS[expected.kind];
  if (!allowed || expected.unitId !== allowed.unitId || !allowed.schemaVersions.includes(expected.schemaVersion)) {
    fail("research artifact kind, unit, or schema is not allowlisted");
  }
  if (!/^[a-f0-9]{64}$/.test(expected.sha256) || !/^[a-f0-9]{64}$/.test(expected.snapshotSha256)) {
    fail("artifact or snapshot digest is invalid");
  }
  if (typeof expected.snapshotId !== "string" || expected.snapshotId.length < 1 || expected.snapshotId.length > 200) {
    fail("snapshot id is invalid");
  }
  if (typeof expected.createdAt !== "string" || !Number.isFinite(Date.parse(expected.createdAt))) {
    fail("artifact timestamp is invalid");
  }
}

function configuredPaths(options: ResearchArtifactReaderOptions): { cwd: string; root: string } {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const configuredRoot = options.artifactRoot ?? process.env.HOLDCO_ARTIFACT_DIR ?? path.join(cwd, "data", "artifacts");
  const root = path.resolve(cwd, configuredRoot);
  return { cwd, root };
}

function openAndReadBounded(file: string, root: string, canonicalRoot: string): Buffer {
  let rootBefore;
  let targetBefore;
  let descriptor: number | undefined;
  try {
    rootBefore = lstatSync(root);
    if (!rootBefore.isDirectory() || rootBefore.isSymbolicLink()) fail("artifact root is not a real directory");
    if (realpathSync(root) !== canonicalRoot) fail("artifact root changed while resolving");

    targetBefore = lstatSync(file);
    if (!targetBefore.isFile() || targetBefore.isSymbolicLink()) fail("artifact is not a regular file");
    if (realpathSync(file) !== path.join(canonicalRoot, path.basename(file))) fail("artifact resolves outside its canonical root");
    if (targetBefore.size > MAX_ARTIFACT_BYTES) fail("artifact exceeds the size limit");
    if (constants.O_NOFOLLOW === undefined) fail("no-follow file access is unavailable");

    descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== targetBefore.dev || opened.ino !== targetBefore.ino) {
      fail("artifact changed while opening");
    }

    const capacity = MAX_ARTIFACT_BYTES + 1;
    const bytes = Buffer.allocUnsafe(capacity);
    let offset = 0;
    while (offset < capacity) {
      const count = readSync(descriptor, bytes, offset, capacity - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset > MAX_ARTIFACT_BYTES) fail("artifact exceeds the size limit");

    const openedAfterRead = fstatSync(descriptor);
    if (!openedAfterRead.isFile() || openedAfterRead.dev !== opened.dev || openedAfterRead.ino !== opened.ino || openedAfterRead.size > MAX_ARTIFACT_BYTES) {
      fail("artifact changed while reading");
    }

    const targetAfter = lstatSync(file);
    const rootAfter = lstatSync(root);
    if (targetAfter.isSymbolicLink() || !targetAfter.isFile() || targetAfter.dev !== opened.dev || targetAfter.ino !== opened.ino) {
      fail("artifact path changed while reading");
    }
    if (rootAfter.isSymbolicLink() || !rootAfter.isDirectory() || rootAfter.dev !== rootBefore.dev || rootAfter.ino !== rootBefore.ino || realpathSync(root) !== canonicalRoot) {
      fail("artifact root changed while reading");
    }
    return bytes.subarray(0, offset);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("research artifact verification failed:")) throw error;
    return fail("artifact file is missing or unreadable");
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/**
 * Read one exact Research Agent artifact only after its database identity,
 * provenance metadata, configured path, file type, size, UTF-8 JSON schema,
 * and SHA-256 digest have all been verified. This function performs no writes.
 */
export function readResearchArtifact(
  db: Database.Database,
  expected: ExpectedResearchArtifact,
  options: ResearchArtifactReaderOptions = {},
): string {
  validateExpected(expected);
  const rows = db.prepare(`
    SELECT id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json
    FROM artifacts WHERE id = ?
  `).all(expected.id) as ArtifactRow[];
  if (rows.length !== 1) fail(rows.length === 0 ? "artifact record does not exist" : "artifact id has duplicate database records");
  const row = rows[0]!;
  if (row.id !== expected.id || row.unit_id !== expected.unitId || row.kind !== expected.kind ||
    row.schema_version !== expected.schemaVersion || row.sha256 !== expected.sha256 ||
    row.created_at !== expected.createdAt || row.retention !== "active") {
    fail("artifact record does not match the run receipt or active retention policy");
  }

  let metadata: unknown;
  try {
    metadata = JSON.parse(row.metadata_json) as unknown;
  } catch {
    fail("artifact provenance metadata is invalid");
  }
  if (!isPlainRecord(metadata) || Object.keys(metadata).sort().join(",") !== "runId,snapshotId,snapshotSha256" || metadata.runId !== expected.runId ||
    metadata.snapshotId !== expected.snapshotId || metadata.snapshotSha256 !== expected.snapshotSha256) {
    fail("artifact provenance metadata does not match the run receipt");
  }

  const { cwd, root } = configuredPaths(options);
  const expectedFile = path.join(root, `${expected.id}.json`);
  const expectedStoredPath = path.relative(cwd, expectedFile);
  if (row.path !== expectedStoredPath) fail("stored artifact path is not the expected flat research artifact path");

  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(root);
  } catch {
    fail("artifact root is missing or unreadable");
  }
  const bytes = openAndReadBounded(expectedFile, root, canonicalRoot);
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expected.sha256) fail("artifact content hash does not match the run receipt");

  let content: string;
  let document: unknown;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    document = JSON.parse(content) as unknown;
  } catch {
    fail("artifact is not valid UTF-8 JSON");
  }
  const legacyBaseV1WithoutEmbeddedVersion = expected.kind === "base_token_profile" && expected.schemaVersion === "base-token-profile-v1" &&
    isPlainRecord(document) && !Object.hasOwn(document, "schemaVersion");
  if (!isPlainRecord(document) || (!legacyBaseV1WithoutEmbeddedVersion && document.schemaVersion !== expected.schemaVersion) ||
    document.sourceSnapshotId !== expected.snapshotId || document.sourceSnapshotSha256 !== expected.snapshotSha256) {
    fail("artifact JSON schema or snapshot provenance does not match the receipt");
  }
  if (expected.kind !== "crypto_reference_brief" && document.runId !== expected.runId) {
    fail("artifact JSON run id does not match the receipt");
  }
  return content;
}
