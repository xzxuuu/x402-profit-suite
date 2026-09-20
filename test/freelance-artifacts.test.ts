import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { createFreelanceJob, setFreelanceArtifacts, setFreelanceReviewStatus, transitionFreelanceJob } from "../src/kernel/jobs.js";
import { setUnitStatus } from "../src/kernel/unit-state.js";

test("artifact replacement preserves state, invalidates review, and audits once", () => {
  resetDatabaseForTests();
  setUnitStatus("freelance", "active", "test fixture enables historical freelance workflow");
  const job = createFreelanceJob({ platform: "synthetic", title: "fixture", scope: "fixture", acceptanceCriteria: ["fixture"], amountMicros: 1, currency: "USD" });
  for (const status of ["qualified", "proposal", "accepted", "in_progress", "review"] as const) transitionFreelanceJob(job.id, status);
  setFreelanceReviewStatus(job.id, "approved");
  const before = getDatabase().prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number };
  const updated = setFreelanceArtifacts(job.id, ["fixture:readme-v2"]);
  assert.equal(updated.status, "review");
  assert.equal(updated.reviewStatus, "pending");
  assert.deepEqual(updated.artifactRefs, ["fixture:readme-v2"]);
  assert.deepEqual(setFreelanceArtifacts(job.id, ["fixture:readme-v2"]), updated);
  assert.deepEqual(getDatabase().prepare("SELECT COUNT(*) AS n FROM events").get(), { n: before.n + 1 });
  assert.throws(() => transitionFreelanceJob(job.id, "delivered"), /approved human review/);
  assert.deepEqual(setFreelanceArtifacts(job.id, []).artifactRefs, []);
  setFreelanceArtifacts(job.id, ["fixture:final"]);
  setFreelanceReviewStatus(job.id, "approved");
  transitionFreelanceJob(job.id, "delivered");
  const snapshot = getDatabase().prepare("SELECT * FROM events").all();
  assert.throws(() => setFreelanceArtifacts(job.id, []), /cannot be changed/);
  assert.deepEqual(getDatabase().prepare("SELECT * FROM events").all(), snapshot);
});

test("artifact CLI rejects unconfirmed or ambiguous commands before creating a database", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bh-artifacts-"));
  const db = path.join(dir, "fixture.sqlite");
  try {
    for (const args of [
      ["job", "fixture:a"], ["job", "--write-mode", "fixture:a"],
      ["job", "--write-mode", "--confirm"],
      ["job", "--write-mode", "--confirm", "--clear", "fixture:a"],
      ["job", "--write-mode", "--confirm", "--unknown"],
      ["job", "--write-mode", "--confirm", "fixture:a", "fixture:a"],
    ]) {
      const result = spawnSync(process.execPath, ["--import", "tsx", "src/cli-freelance.ts", "artifacts", ...args], { env: { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: db }, encoding: "utf8" });
      assert.equal(result.status, 1);
      assert.equal(existsSync(db), false);
    }
    const run = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/cli-freelance.ts", ...args], { env: { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: db }, encoding: "utf8" });
    const archived = run(["add", "synthetic", "fixture", "1", "fixture", "fixture"]);
    assert.equal(archived.status, 1);
    assert.match(archived.stderr, /unit freelance is archived/);
    const activated = spawnSync(process.execPath, ["--import", "tsx", "src/cli-units.ts", "set", "freelance", "active", "--write-mode", "--confirm"], { env: { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: db }, encoding: "utf8" });
    assert.equal(activated.status, 0);
    const added = run(["add", "synthetic", "fixture", "1", "fixture", "fixture"]);
    assert.equal(added.status, 0);
    const id = /created (job-[\w-]+)/.exec(added.stdout)?.[1];
    assert.ok(id);
    const attached = run(["artifacts", id, "--write-mode", "--confirm", "fixture:v1"]);
    assert.equal(attached.status, 0);
    assert.match(attached.stdout, /status=lead review=pending artifacts=1/);
    const cleared = run(["artifacts", id, "--write-mode", "--confirm", "--clear"]);
    assert.equal(cleared.status, 0);
    assert.match(cleared.stdout, /artifacts=0/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test.after(() => closeDatabaseForTests());
