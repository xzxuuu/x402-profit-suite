import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_REVIEW_LIMITS,
  reviewCurrentRepositorySource,
  reviewLocalTypeScript,
  type LocalSourceFile,
} from "../src/research/local-security-review.js";

function file(path: string, content: string): LocalSourceFile {
  return { path, content };
}

function withTemporaryRepository(action: (root: string) => void): void {
  const previousDirectory = process.cwd();
  const root = mkdtempSync(path.join(os.tmpdir(), "bh-local-review-"));
  mkdirSync(path.join(root, "src"));
  try {
    process.chdir(root);
    action(root);
  } finally {
    process.chdir(previousDirectory);
    rmSync(root, { recursive: true, force: true });
  }
}

function isSymlinkUnavailable(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    ["EPERM", "EACCES", "ENOTSUP", "EINVAL"].includes(String(error.code));
}

test("detects dynamic eval and Function constructors with hashed, excerpt-free locations", () => {
  const content = [
    "const first = eval(input);",
    "const second = new Function('return ' + input);",
    "const third = Function(input);",
  ].join("\n");
  const report = reviewLocalTypeScript([file("review.ts", content)]);

  assert.deepEqual(report.findings.map((finding) => finding.ruleId), [
    "BH-LOCAL-SEC-001-DYNAMIC-CODE",
    "BH-LOCAL-SEC-001-DYNAMIC-CODE",
    "BH-LOCAL-SEC-001-DYNAMIC-CODE",
  ]);
  assert.deepEqual(report.findings.map((finding) => finding.evidence.line), [1, 2, 3]);
  for (const finding of report.findings) {
    assert.equal(finding.severity, "high");
    assert.equal(finding.confidence, "high");
    assert.equal(finding.heuristic, true);
    assert.equal(finding.proofOfExploitability, false);
    assert.equal(finding.evidence.file, "review.ts");
    assert.equal(finding.evidence.sourceSha256, createHash("sha256").update(content).digest("hex"));
    assert.equal("sourceExcerpt" in finding.evidence, false);
  }
  assert.match(report.limitations[0]!, /not proof of exploitability/);
});

test("detects only globalThis and window eval calls with deterministic hashed locations", () => {
  const content = [
    "globalThis.eval(source);",
    "window.eval(source);",
    "sandbox.eval(source);",
    "// globalThis.eval(source);",
    'const example = "window.eval(source);";',
    "const template = `globalThis.eval(source);`;",
  ].join("\n");
  const files = [file("qualified-eval.ts", content)];
  const report = reviewLocalTypeScript(files);
  const repeated = reviewLocalTypeScript(files);

  assert.deepEqual(report, repeated);
  assert.equal(report.findings.length, 2);
  assert.deepEqual(report.findings.map((finding) => finding.ruleId), [
    "BH-LOCAL-SEC-001-DYNAMIC-CODE",
    "BH-LOCAL-SEC-001-DYNAMIC-CODE",
  ]);
  assert.deepEqual(report.findings.map((finding) => ({
    file: finding.evidence.file,
    line: finding.evidence.line,
    column: finding.evidence.column,
    sourceSha256: finding.evidence.sourceSha256,
  })), [
    { file: "qualified-eval.ts", line: 1, column: 1, sourceSha256: createHash("sha256").update(content).digest("hex") },
    { file: "qualified-eval.ts", line: 2, column: 1, sourceSha256: createHash("sha256").update(content).digest("hex") },
  ]);
  assert.ok(report.findings.every((finding) => finding.heuristic && !finding.proofOfExploitability));
  assert.ok(report.findings.every((finding) => !("sourceExcerpt" in finding.evidence)));
});

test("detects imported and namespace child-process shell execution but permits shell false", () => {
  const report = reviewLocalTypeScript([file("process.ts", [
    "import { spawn as run, execFile } from 'node:child_process';",
    "import * as cp from 'child_process';",
    "run(command, { shell: true });",
    "execFile(command, { shell: true });",
    "cp.spawn(command, { shell: true });",
    "run(command, { shell: false });",
    "cp.spawn(command, { shell: false });",
  ].join("\n"))]);

  assert.equal(report.findings.length, 3);
  assert.deepEqual(report.findings.map((finding) => finding.ruleId), Array(3).fill("BH-LOCAL-SEC-002-SHELL-EXEC"));
  assert.deepEqual(report.findings.map((finding) => finding.evidence.line), [3, 4, 5]);
});

test("detects shell-based exec APIs and CommonJS child-process bindings", () => {
  const report = reviewLocalTypeScript([file("process.cjs.ts", [
    "const cp = require('node:child_process');",
    "cp.exec('echo hi');",
    "const { spawn: run } = require('child_process');",
    "run(command, { shell: true });",
    "const unrelated = { exec: (value: string) => value };",
    "unrelated.exec('safe');",
  ].join("\n"))]);

  assert.equal(report.findings.length, 2);
  assert.deepEqual(report.findings.map((finding) => finding.evidence.line), [2, 4]);
});

test("detects DOM HTML sinks and leaves textContent controls alone", () => {
  const report = reviewLocalTypeScript([file("dom.ts", [
    "element.innerHTML = markup;",
    "element.outerHTML += markup;",
    "element.insertAdjacentHTML('beforeend', markup);",
    "document.write(markup);",
    "element.textContent = userText;",
    "const safe = document.createTextNode(userText);",
  ].join("\n"))]);

  assert.equal(report.findings.length, 4);
  assert.ok(report.findings.every((finding) => finding.ruleId === "BH-LOCAL-SEC-003-DOM-HTML-SINK"));
  assert.deepEqual(report.findings.map((finding) => finding.evidence.line), [1, 2, 3, 4]);
  assert.ok(report.findings.every((finding) => finding.severity === "medium"));
});

test("comments and strings are not scanned as source code", () => {
  const report = reviewLocalTypeScript([file("text.ts", [
    "// eval(input); element.innerHTML = value; spawn(cmd, { shell: true });",
    "const example = \"eval(input); element.innerHTML = value;\";",
    "const template = `new Function(value); document.write(value);`;",
    "const safe = JSON.parse(example);",
  ].join("\n"))]);
  assert.deepEqual(report.findings, []);
});

test("results are stable across supplied file order and findings are sorted deterministically", () => {
  const files = [
    file("z.ts", "element.innerHTML = value;"),
    file("a.ts", "const result = eval(value);"),
  ];
  const first = reviewLocalTypeScript(files);
  const second = reviewLocalTypeScript([...files].reverse());
  assert.deepEqual(first, second);
  assert.deepEqual(first.findings.map((finding) => finding.evidence.file), ["a.ts", "z.ts"]);
});

test("rejects path traversal, duplicates, and file-count or byte-limit overflows", () => {
  assert.throws(() => reviewLocalTypeScript([file("../outside.ts", "const x = 1;")]), /traversal/);
  assert.throws(() => reviewLocalTypeScript([file("same.ts", ""), file("same.ts", "")]), /duplicate/);
  assert.throws(() => reviewLocalTypeScript(Array.from({ length: LOCAL_REVIEW_LIMITS.files + 1 }, (_, index) => file(`f${index}.ts`, ""))), /file count/);
  assert.throws(() => reviewLocalTypeScript([file("large.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes + 1))]), /per-file byte limit/);
  assert.throws(() => reviewLocalTypeScript([
    file("a.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("b.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("c.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("d.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("e.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("f.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("g.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("h.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
    file("i.ts", "x".repeat(LOCAL_REVIEW_LIMITS.fileBytes)),
  ]), /total source bytes/);
});

test("repository mode only reports the checkout src tree", () => {
  const report = reviewCurrentRepositorySource();
  assert.equal(report.scope, "repository-src-typescript-only");
  assert.ok(report.filesAnalyzed > 0);
  assert.ok(report.findings.every((finding) => finding.evidence.file.startsWith("src/")));
  assert.ok(report.filesAnalyzed <= LOCAL_REVIEW_LIMITS.files);
  assert.ok(report.totalBytes <= LOCAL_REVIEW_LIMITS.totalBytes);
});

test("repository mode rejects directory trees deeper than the configured limit", () => {
  withTemporaryRepository((root) => {
    let current = path.join(root, "src");
    for (let depth = 0; depth <= LOCAL_REVIEW_LIMITS.depth; depth++) {
      current = path.join(current, `nested-${depth}`);
      mkdirSync(current);
    }

    assert.throws(() => reviewCurrentRepositorySource(), /directory depth limit/);
  });
});

test("repository mode rejects trees with too many directories", () => {
  withTemporaryRepository((root) => {
    const sourceRoot = path.join(root, "src");
    for (let index = 0; index < LOCAL_REVIEW_LIMITS.directories; index++) {
      mkdirSync(path.join(sourceRoot, `directory-${index}`));
    }

    assert.throws(() => reviewCurrentRepositorySource(), /directory limit/);
  });
});

test("repository mode does not follow source-file or directory symlinks when supported", (t) => {
  withTemporaryRepository((root) => {
    const sourceRoot = path.join(root, "src");
    const externalFile = path.join(root, "outside.ts");
    const externalDirectory = path.join(root, "outside-directory");
    writeFileSync(externalFile, "eval('outside');\n");
    mkdirSync(externalDirectory);
    writeFileSync(path.join(externalDirectory, "also-outside.ts"), "document.body.innerHTML = value;\n");

    try {
      symlinkSync(externalFile, path.join(sourceRoot, "linked-file.ts"));
      symlinkSync(externalDirectory, path.join(sourceRoot, "linked-directory"), "dir");
    } catch (error) {
      if (isSymlinkUnavailable(error)) {
        t.skip("the current platform does not permit creating symlinks");
        return;
      }
      throw error;
    }

    const report = reviewCurrentRepositorySource();
    assert.equal(report.filesAnalyzed, 0);
    assert.deepEqual(report.findings, []);
  });
});
