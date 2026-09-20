import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { readResearchArtifact, type ExpectedResearchArtifact } from "../src/kernel/research-artifact-reader.js";

const runId = "research-11111111-1111-4111-8111-111111111111";
const artifactId = "artifact-22222222-2222-4222-8222-222222222222";
const createdAt = "2026-09-20T12:00:00.000Z";
const snapshotId = "snapshot-33333333-3333-4333-8333-333333333333";
const snapshotSha256 = "a".repeat(64);

const artifactCases = [
  { unitId: "data", kind: "crypto_reference_brief", schemaVersion: "crypto-reference-v1" },
  { unitId: "data", kind: "base_token_profile", schemaVersion: "base-token-profile-v1" },
  { unitId: "data", kind: "base_token_profile", schemaVersion: "base-token-profile-v2" },
  { unitId: "data", kind: "base_token_profile", schemaVersion: "base-token-profile-v3" },
  { unitId: "data", kind: "pump_fun_mint_profile", schemaVersion: "pumpfun-mint-profile-v1" },
  { unitId: "security", kind: "local_security_review", schemaVersion: "local-security-review-v1" },
] as const;

type ArtifactCase = (typeof artifactCases)[number];

function createFixture(t: TestContext, artifactCase: ArtifactCase = artifactCases[0]!, contentOverride?: Buffer | string) {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "research-artifact-reader-"));
  const cwd = path.join(tempRoot, "workspace");
  const artifactRoot = path.join(cwd, "data", "artifacts");
  mkdirSync(artifactRoot, { recursive: true });
  const file = path.join(artifactRoot, `${artifactId}.json`);
  const runBoundContent: Record<string, unknown> = {
    sourceSnapshotId: snapshotId,
    sourceSnapshotSha256: snapshotSha256,
    report: "verified fixture",
  };
  if (!(artifactCase.kind === "base_token_profile" && artifactCase.schemaVersion === "base-token-profile-v1")) {
    runBoundContent.schemaVersion = artifactCase.schemaVersion;
  }
  if (artifactCase.kind !== "crypto_reference_brief") runBoundContent.runId = runId;
  const content = contentOverride ?? JSON.stringify(runBoundContent, null, 2);
  const contentBuffer = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  writeFileSync(file, contentBuffer, { flag: "wx" });

  const db = new Database(":memory:");
  db.exec(`CREATE TABLE artifacts (
    id TEXT NOT NULL,
    unit_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    schema_version TEXT NOT NULL,
    created_at TEXT NOT NULL,
    retention TEXT NOT NULL,
    metadata_json TEXT NOT NULL
  )`);
  const sha256 = createHash("sha256").update(contentBuffer).digest("hex");
  const record: ExpectedResearchArtifact = {
    id: artifactId,
    runId,
    unitId: artifactCase.unitId,
    kind: artifactCase.kind,
    schemaVersion: artifactCase.schemaVersion,
    sha256,
    createdAt,
    snapshotId,
    snapshotSha256,
  };
  const metadata = { runId, snapshotId, snapshotSha256 };
  db.prepare(`INSERT INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(record.id, record.unitId, record.kind, path.relative(cwd, file), record.sha256, record.schemaVersion, record.createdAt, "active", JSON.stringify(metadata));

  t.after(() => {
    db.close();
    rmSync(tempRoot, { recursive: true, force: true });
  });
  return { db, record, cwd, artifactRoot, file, content: contentBuffer };
}

function assertVerificationFailure(fn: () => unknown, pattern: RegExp) {
  assert.throws(fn, (error: unknown) => error instanceof Error &&
    error.message.startsWith("research artifact verification failed:") && pattern.test(error.message));
}

test("reads verified JSON for each allowlisted research artifact schema version", async (t) => {
  for (const artifactCase of artifactCases) {
    await t.test(artifactCase.kind, (subtest) => {
      const fixture = createFixture(subtest, artifactCase);
      const beforeChanges = fixture.db.prepare("SELECT total_changes() AS n").get() as { n: number };
      const content = readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd });
      assert.equal(content, fixture.content.toString("utf8"));
      const embeddedSchemaVersion = JSON.parse(content).schemaVersion;
      if (artifactCase.kind === "base_token_profile" && artifactCase.schemaVersion === "base-token-profile-v1") {
        assert.equal(embeddedSchemaVersion, undefined, "legacy Base v1 artifacts predate embedded schemaVersion");
      } else {
        assert.equal(embeddedSchemaVersion, artifactCase.schemaVersion);
      }
      assert.deepEqual(fixture.db.prepare("SELECT total_changes() AS n").get(), beforeChanges);
    });
  }
});

test("rejects a non-allowlisted unit, kind, or schema combination", (t) => {
  const fixture = createFixture(t);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, {
    ...fixture.record,
    unitId: "security",
  }, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /not allowlisted/);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, {
    ...fixture.record,
    schemaVersion: "unexpected-v1",
  }, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /not allowlisted/);
  for (const kind of ["constructor", "__proto__"] as const) {
    assertVerificationFailure(() => readResearchArtifact(fixture.db, {
      ...fixture.record,
      kind,
    } as unknown as ExpectedResearchArtifact, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /not allowlisted/);
  }
});

test("rejects malformed artifact and run identifiers before database access", (t) => {
  const fixture = createFixture(t);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, { ...fixture.record, id: "../../outside.json" }, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /artifact id is invalid/);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, { ...fixture.record, runId: "../../run" }, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /run id is invalid/);
});

test("requires an active artifact row matching receipt identity and provenance", (t) => {
  const fixture = createFixture(t);
  fixture.db.prepare("UPDATE artifacts SET retention='expired' WHERE id=?").run(fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /active retention/);

  fixture.db.prepare("UPDATE artifacts SET retention='active', metadata_json=? WHERE id=?")
    .run(JSON.stringify({ runId: "research-99999999-9999-4999-8999-999999999999", snapshotId, snapshotSha256 }), fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /provenance metadata/);

  fixture.db.prepare("UPDATE artifacts SET metadata_json=?, unit_id='security' WHERE id=?")
    .run(JSON.stringify({ runId, snapshotId, snapshotSha256 }), fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /does not match/);
});

test("rejects duplicate rows for one artifact id", (t) => {
  const fixture = createFixture(t);
  fixture.db.prepare("INSERT INTO artifacts SELECT * FROM artifacts WHERE id=?").run(fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /duplicate database records/);
});

test("rejects a mismatched stored path instead of following database path input", (t) => {
  const fixture = createFixture(t);
  fixture.db.prepare("UPDATE artifacts SET path=? WHERE id=?").run("../../outside.json", fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /expected flat/);
});

test("rejects a final-component symlink", (t) => {
  const fixture = createFixture(t);
  const outside = path.join(path.dirname(fixture.artifactRoot), "outside.json");
  writeFileSync(outside, fixture.content);
  unlinkSync(fixture.file);
  symlinkSync(outside, fixture.file);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: fixture.artifactRoot, cwd: fixture.cwd }), /regular file|missing or unreadable/);
});

test("rejects a configured artifact root that is itself a symlink", (t) => {
  const fixture = createFixture(t);
  const aliasRoot = path.join(fixture.cwd, "artifact-alias");
  symlinkSync(fixture.artifactRoot, aliasRoot, "dir");
  fixture.db.prepare("UPDATE artifacts SET path=? WHERE id=?")
    .run(path.relative(fixture.cwd, path.join(aliasRoot, `${fixture.record.id}.json`)), fixture.record.id);
  assertVerificationFailure(() => readResearchArtifact(fixture.db, fixture.record, { artifactRoot: aliasRoot, cwd: fixture.cwd }), /real directory/);
});

test("rejects oversized and tampered content even when the database row is otherwise valid", (t) => {
  const oversized = createFixture(t);
  writeFileSync(oversized.file, Buffer.alloc(512 * 1024 + 1, 0x61));
  assertVerificationFailure(() => readResearchArtifact(oversized.db, oversized.record, { artifactRoot: oversized.artifactRoot, cwd: oversized.cwd }), /size limit/);

  const tampered = createFixture(t);
  writeFileSync(tampered.file, Buffer.from(`${tampered.content.toString("utf8")} `));
  assertVerificationFailure(() => readResearchArtifact(tampered.db, tampered.record, { artifactRoot: tampered.artifactRoot, cwd: tampered.cwd }), /hash/);
});

test("rejects invalid UTF-8, malformed JSON, and mismatched embedded provenance", (t) => {
  const invalidUtf8 = createFixture(t, artifactCases[0], Buffer.from([0xff, 0xfe]));
  assertVerificationFailure(() => readResearchArtifact(invalidUtf8.db, invalidUtf8.record, { artifactRoot: invalidUtf8.artifactRoot, cwd: invalidUtf8.cwd }), /UTF-8 JSON/);

  const malformedJson = createFixture(t, artifactCases[0], "{not-json");
  assertVerificationFailure(() => readResearchArtifact(malformedJson.db, malformedJson.record, { artifactRoot: malformedJson.artifactRoot, cwd: malformedJson.cwd }), /UTF-8 JSON/);

  const wrongProvenance = createFixture(t, artifactCases[1], JSON.stringify({
    schemaVersion: "base-token-profile-v1",
    runId: "research-99999999-9999-4999-8999-999999999999",
    sourceSnapshotId: snapshotId,
    sourceSnapshotSha256: snapshotSha256,
  }));
  assertVerificationFailure(() => readResearchArtifact(wrongProvenance.db, wrongProvenance.record, { artifactRoot: wrongProvenance.artifactRoot, cwd: wrongProvenance.cwd }), /run id/);
});

test("rejects missing artifact records and missing files", (t) => {
  const missingRow = createFixture(t);
  missingRow.db.prepare("DELETE FROM artifacts WHERE id=?").run(missingRow.record.id);
  assertVerificationFailure(() => readResearchArtifact(missingRow.db, missingRow.record, { artifactRoot: missingRow.artifactRoot, cwd: missingRow.cwd }), /record does not exist/);

  const missingFile = createFixture(t);
  unlinkSync(missingFile.file);
  assertVerificationFailure(() => readResearchArtifact(missingFile.db, missingFile.record, { artifactRoot: missingFile.artifactRoot, cwd: missingFile.cwd }), /missing or unreadable/);
});
