import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { githubReadmeReport } from "../src/challenge/github-report.js";

const revision = "a".repeat(40);
const bytes = Buffer.from("## Installation\nSynthetic fixture text");
const file = { type: "file", encoding: "base64", size: bytes.length, content: bytes.toString("base64"), sha: createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") };
function mock(body: unknown = file, commit: unknown = { sha: revision }) {
  let calls = 0;
  return (async (_url, options) => {
    assert.equal(options?.redirect, "error");
    assert.equal(options?.method, "GET");
    assert.ok(options?.signal);
    assert.equal(new Headers(options?.headers).has("authorization"), false);
    return new Response(JSON.stringify(calls++ === 0 ? commit : body));
  }) as typeof fetch;
}

test("GitHub acquisition pins requests, verifies blob bytes, and never emits source text", async () => {
  const urls: string[] = [];
  const inner = mock();
  const report = await githubReadmeReport("synthetic/example", revision, async (url, options) => { urls.push(String(url)); return inner(url, options); });
  assert.deepEqual(urls, [`https://api.github.com/repos/synthetic/example/commits/${revision}`, `https://api.github.com/repos/synthetic/example/readme?ref=${revision}`]);
  assert.equal(report.acquisition.blobSha, file.sha);
  assert.equal(report.acquisition.readmeSha256, report.provenance.readmeSha256);
  assert.equal(report.findings[0].status, "signal_found");
  assert.ok(!JSON.stringify(report).includes("Synthetic fixture text"));
});

test("GitHub acquisition rejects malformed input before transport", async () => {
  const forbidden = async () => { assert.fail("network must not run"); };
  for (const repo of ["../repo", "owner/..", "https://github.com/a/b", "owner/repo?x=1", "a/b/c"]) await assert.rejects(githubReadmeReport(repo, revision, forbidden));
  await assert.rejects(githubReadmeReport("a/b", "main", forbidden));
});

test("GitHub acquisition refuses inconsistent source evidence", async () => {
  for (const change of [{ sha: "b".repeat(40) }, { size: 1 }, { encoding: "none" }, { type: "symlink" }, { content: "!!" }, { size: 262_145 }]) await assert.rejects(githubReadmeReport("a/b", revision, mock({ ...file, ...change })));
  await assert.rejects(githubReadmeReport("a/b", revision, mock(file, { sha: "b".repeat(40) })), /commit mismatch/);
});

test("GitHub transport suppresses remote errors and bounds streamed bodies", async () => {
  for (const status of [302, 403, 404, 500]) await assert.rejects(githubReadmeReport("a/b", revision, async () => new Response("untrusted response", { status })), /^Error: GitHub source unavailable$/);
  await assert.rejects(githubReadmeReport("a/b", revision, async () => { throw new Error("untrusted error"); }), /^Error: GitHub request failed or timed out$/);
  await assert.rejects(githubReadmeReport("a/b", revision, async () => new Response("x".repeat(524_289))), /size limit/);
  await assert.rejects(githubReadmeReport("a/b", revision, async () => new Response("untrusted invalid JSON")), /^Error: GitHub response is not valid JSON$/);
});
