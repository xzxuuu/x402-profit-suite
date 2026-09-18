import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from "jose";
import { accessVerifier, privateAccessGate, isPrivateWorkspaceHost, isPrivateWorkspacePath, isPublicServicePath } from "../src/control/private-access.js";
import { readFileSync } from "node:fs";
import { createOpsApp } from "../src/control/app.js";
import type { AddressInfo } from "node:net";

test("private access verifies signature, app audience, expiry and exact owner", async () => {
  const pair = await generateKeyPair("RS256");
  const jwk = await exportJWK(pair.publicKey);
  const config = { team: "bh-fixture", audience: "a".repeat(64), ownerEmail: "owner@example.test" };
  const verify = accessVerifier(config, createLocalJWKSet({ keys: [{ ...jwk, kid: "fixture", alg: "RS256" }] }));
  const sign = (changes = {}) => new SignJWT({
    iss: "https://bh-fixture.cloudflareaccess.com", aud: config.audience,
    sub: "fixture-owner", email: config.ownerEmail, type: "app",
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300,
    ...changes,
  }).setProtectedHeader({ alg: "RS256", kid: "fixture" }).sign(pair.privateKey);
  await verify(await sign());
  for (const changes of [
    { email: "other@example.test" }, { aud: "b".repeat(64) },
    { iss: "https://other.cloudflareaccess.com" }, { exp: 1 },
    { type: "service" }, { sub: "" }, { exp: undefined },
    { nbf: Math.floor(Date.now() / 1000) + 600 },
  ]) await assert.rejects(verify(await sign(changes)));
  const valid = await sign();
  const pieces = valid.split(".");
  pieces[1] = Buffer.from(JSON.stringify({ email: config.ownerEmail })).toString("base64url");
  await assert.rejects(verify(pieces.join(".")));
  await assert.rejects(verify(""));
  await assert.rejects(verify("x".repeat(16385)));
  assert.throws(() => accessVerifier({ ...config, team: "evil.test/path" }));
});

test("private gate fails closed, never trusts email headers, and denies all writes", async () => {
  async function request(verify: ((token: string) => Promise<void>) | undefined, method: string, token = "") {
    let status = 200; let advanced = false;
    const headers: Record<string, string> = {};
    const res = { setHeader: (key: string, value: string) => { headers[key] = value; },
      status: (value: number) => { status = value; return res; }, send: () => res };
    await privateAccessGate(verify)({ method, get: (key: string) => key === "cf-access-jwt-assertion" ? token : "owner@example.test" } as any,
      res as any, () => { advanced = true; });
    return { status, advanced, headers };
  }
  assert.equal((await request(undefined, "GET")).status, 503);
  const verify = async (token: string) => { if (token !== "synthetic-assertion") throw new Error("denied"); };
  assert.equal((await request(verify, "GET")).status, 403);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const result = await request(verify, method, "synthetic-assertion");
    assert.equal(result.status, 405); assert.equal(result.advanced, false);
  }
  for (const method of ["GET", "HEAD"]) {
    const result = await request(verify, method, "synthetic-assertion");
    assert.equal(result.advanced, true); assert.equal(result.headers["Cache-Control"], "no-store");
  }
  assert.equal(isPrivateWorkspaceHost("bh.dev"), true);
  assert.equal(isPrivateWorkspaceHost("BH.DEV:443"), true);
  for (const host of [undefined, "api.bh.dev", "bh.dev.evil.test", "bh.dev,evil.test"]) assert.equal(isPrivateWorkspaceHost(host), false);
  assert.throws(() => createOpsApp({ remote: true, writeMode: true }));
});

test("single-domain routing keeps private data outside public API exceptions", () => {
  for (const path of ["/api/github-stats", "/api/summarize-batch", "/health", "/pricing", "/stats", "/paywall.js"]) assert.equal(isPublicServicePath(path), true);
  for (const path of ["/", "/login", "/admin", "/workspace-api/overview", "/api", "/api-private/overview", "/API/overview", "/api%2foverview", "/api/../ops/index.html", "/api/overview", "/health/private", "/ledger", "/risk"]) assert.equal(isPublicServicePath(path), false);
  for (const path of ["/admin", "/admin/", "/ADMIN/ops.js", "/workspace-api", "/Workspace-API/overview", "/identity", "/IDENTITY/", "/ledger", "/ledger/", "/risk", "/RISK/"]) assert.equal(isPrivateWorkspacePath(path), true);
  for (const path of ["/", "/login", "/index.js", "/api/github-stats", "/administrator", "/workspace-api-public"]) assert.equal(isPrivateWorkspacePath(path), false);
  const app = readFileSync("src/control/app.ts", "utf8");
  const ui = readFileSync("public/ops/ops.js", "utf8");
  assert.ok(!app.includes('"/api/'));
  assert.ok(!ui.includes('"/api/') && !ui.includes('`/api/'));
  assert.ok(app.includes('"/workspace-api/overview"'));
  assert.ok(ui.includes('"/workspace-api/overview"'));
});

test("remote admin redirects only the slashless path", async () => {
  const server = createOpsApp({ remote: true }).listen(0);
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const slashless = await fetch(`${base}/admin`, { redirect: "manual" });
    assert.equal(slashless.status, 308);
    assert.equal(slashless.headers.get("location"), "/admin/");
    const canonical = await fetch(`${base}/admin/`, { redirect: "manual" });
    assert.equal(canonical.status, 200);
    assert.match(await canonical.text(), /Being Human/);
    const asset = await fetch(`${base}/admin/ops.js`, { redirect: "manual" });
    assert.equal(asset.status, 200);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
