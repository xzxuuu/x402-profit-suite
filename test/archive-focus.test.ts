import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDatabase } from "../src/kernel/database.js";

const archivedUnits = ["freelance", "growth", "labs", "treasury"] as const;

test("portfolio-focus migration archives only deferred units and records their prior state", () => {
  const root = mkdtempSync(path.join(tmpdir(), "bh-focus-migration-"));
  const dbFile = path.join(root, "holdco.sqlite");
  try {
    let db = openDatabase(dbFile, false);
    db.prepare("UPDATE units SET status='active' WHERE id IN ('freelance','growth','labs','treasury')").run();
    db.prepare("DELETE FROM schema_migrations WHERE version=8").run();
    db.close();

    db = openDatabase(dbFile, false);
    for (const unitId of archivedUnits) {
      const state = db.prepare("SELECT status FROM units WHERE id=?").get(unitId) as { status: string };
      assert.equal(state.status, "archived");
      const event = db.prepare("SELECT action, payload_json FROM events WHERE unit_id=? AND action='unit_archived_by_portfolio_focus'").get(unitId) as { action: string; payload_json: string } | undefined;
      assert.ok(event);
      assert.equal(event.action, "unit_archived_by_portfolio_focus");
      assert.deepEqual(JSON.parse(event.payload_json), {
        unitId, from: "active", to: "archived",
        reason: "Portfolio focus narrowed to crypto intelligence and authorized security; operational history is preserved.",
      });
    }
    for (const unitId of ["data", "security", "markets", "payments", "kernel"]) {
      const state = db.prepare("SELECT status FROM units WHERE id=?").get(unitId) as { status: string };
      assert.equal(state.status, "active");
    }
    db.prepare("UPDATE units SET status='active' WHERE id='freelance'").run();
    db.close();

    db = openDatabase(dbFile, false);
    assert.equal((db.prepare("SELECT status FROM units WHERE id='freelance'").get() as { status: string }).status, "active");
    assert.equal((db.prepare("SELECT COUNT(*) AS count FROM events WHERE unit_id='freelance' AND action='unit_archived_by_portfolio_focus'").get() as { count: number }).count, 1);
    db.close();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("archived Growth and Labs workflows are read-only until explicit audited reactivation", () => {
  const root = mkdtempSync(path.join(tmpdir(), "bh-focus-cli-"));
  const dbFile = path.join(root, "holdco.sqlite");
  const run = (script: string, args: string[]) => spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    env: { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: dbFile }, encoding: "utf8",
  });
  const setState = (unit: string, state: string) => run("src/cli-units.ts", ["set", unit, state, "--write-mode", "--confirm", "--reason", "archive boundary test"]);
  try {
    const labDraft = run("src/labs.ts", ["propose", "fixture", "fixture hypothesis", "GET /api/fixture"]);
    assert.equal(labDraft.status, 1);
    assert.match(labDraft.stderr, /unit labs is archived/);
    const labCheck = run("src/labs.ts", ["check"]);
    assert.equal(labCheck.status, 1);
    assert.match(labCheck.stderr, /unit labs is archived/);

    const growthDraft = run("src/queue.ts", ["propose", "blog", "fixture campaign draft"]);
    assert.equal(growthDraft.status, 1);
    assert.match(growthDraft.stderr, /unit growth is archived/);

    assert.equal(setState("growth", "active").status, 0);
    const created = run("src/queue.ts", ["propose", "blog", "fixture campaign draft"]);
    assert.equal(created.status, 0);
    const postId = /queued (post-[\w-]+)/.exec(created.stdout)?.[1];
    assert.ok(postId);
    assert.equal(setState("growth", "archived").status, 0);
    const approval = run("src/queue.ts", ["approve", postId]);
    assert.equal(approval.status, 1);
    assert.match(approval.stderr, /unit growth is archived/);
    assert.equal(setState("growth", "active").status, 0);
    assert.equal(run("src/queue.ts", ["approve", postId]).status, 0);

    assert.equal(setState("labs", "active").status, 0);
    assert.equal(run("src/labs.ts", ["propose", "fixture", "fixture hypothesis", "GET /api/fixture"]).status, 0);
    assert.equal(setState("labs", "archived").status, 0);
    const archivedCheck = run("src/labs.ts", ["check"]);
    assert.equal(archivedCheck.status, 1);
    assert.match(archivedCheck.stderr, /unit labs is archived/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
