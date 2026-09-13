import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { encodeAbiParameters, encodeEventTopics } from "viem";
import { PONS, PONS_LAUNCH, ponsRpc, scanPons, type ReadRpc } from "../src/chains/pons-monitor.js";

const CODE = "0x60006000"; // Synthetic runtime; no external source or live data in tests.
const FINGERPRINT = createHash("sha256").update(Buffer.from(CODE.slice(2), "hex")).digest("hex");
const H = `0x${"a".repeat(64)}`;
const TX = `0x${"b".repeat(64)}`;
const address = (digit: string) => `0x${digit.repeat(40)}` as `0x${string}`;
function launch(quote = PONS.weth as string): any {
  return { address: PONS.factory, removed: false, blockNumber: "0x64", blockHash: H, transactionHash: TX, logIndex: "0x0",
    topics: encodeEventTopics({ abi: [PONS_LAUNCH], eventName: "TokenLaunched", args: { token: address("1"), curve: address("2"), deployer: address("3") } }),
    data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }], [quote as `0x${string}`, 7n, 123456789012345678901234n]),
  };
}
function fixture(logs: any[] = [launch()]) {
  const calls: { method: string; params: unknown[] }[] = [];
  const rpc: ReadRpc = async (method, params) => {
    calls.push({ method, params });
    if (method === "eth_chainId") return "0x1237";
    if (method === "eth_blockNumber") return "0x70";
    if (method === "eth_getCode") return CODE;
    if (method === "eth_getLogs") return logs;
    return { number: params[0], hash: H, timestamp: "0x69000000" };
  };
  return { calls, rpc };
}

test("Pons discovery decodes exact amounts, deduplicates logs and separates unsupported quotes", async () => {
  const first = launch();
  const other = { ...launch(address("4")), logIndex: "0x1" };
  const f = fixture([other, first, first]);
  const result = await scanPons({ fromBlock: 100, toBlock: 100 }, f.rpc, FINGERPRINT);
  assert.equal(result.launches.length, 2);
  assert.equal(result.launches[0].graduationThresholdAtomic, "123456789012345678901234");
  assert.equal(result.launches[0].quoteSupported, true);
  assert.equal(result.launches[1].quoteSupported, false);
  assert.equal(result.launches[0].executionStatus, "disabled");
  assert.equal(result.deploymentVerification, "observed-code-only");
  assert.equal(result.nextFromBlock, 101);
  const request = f.calls.find(c => c.method === "eth_getLogs")!;
  assert.equal((request.params[0] as any).address, PONS.factory);
  assert.equal((request.params[0] as any).fromBlock, "0x64");
  assert.equal((request.params[0] as any).toBlock, "0x64");
  assert.equal(f.calls.filter(c => c.method === "eth_getBlockByNumber").length, 2);
});

test("Pons refuses bad ranges, wrong network, changed code and inconsistent event batches", async () => {
  const f = fixture();
  await assert.rejects(scanPons({ fromBlock: 0, toBlock: 500 }, f.rpc, FINGERPRINT), /1 to 500/);
  await assert.rejects(scanPons({ fromBlock: NaN }, f.rpc, FINGERPRINT), /block must/);
  assert.equal(f.calls.length, 0);
  await assert.rejects(scanPons({}, async () => "0x1", FINGERPRINT), /chain mismatch/);
  await assert.rejects(scanPons({ toBlock: 101 }, f.rpc, FINGERPRINT), /confirmed head/);
  await assert.rejects(scanPons({}, f.rpc), /runtime code differs/);
  for (const changed of [
    { removed: true }, { address: address("9") }, { data: "0x" }, { topics: [] },
    { blockHash: TX }, { blockNumber: "0x65" }, { transactionHash: "0x12" }, { logIndex: "0x00" },
  ]) {
    await assert.rejects(scanPons({ fromBlock: 100, toBlock: 100 }, fixture([{ ...launch(), ...changed }]).rpc, FINGERPRINT));
  }
  await assert.rejects(scanPons({}, fixture(Array.from({ length: 101 }, () => launch())).rpc, FINGERPRINT), /batch invalid or too large/);
  await assert.rejects(scanPons({}, fixture([launch(), { ...launch(), transactionHash: H }]).rpc, FINGERPRINT), /conflicting duplicate/);
});

test("Pons refuses a reorg instead of emitting a completed snapshot", async () => {
  const f = fixture();
  let headers = 0;
  const rpc: ReadRpc = async (method, params) => {
    const result = await f.rpc(method, params);
    if (method === "eth_getBlockByNumber" && ++headers === 2) return { ...(result as object), hash: TX };
    return result;
  };
  await assert.rejects(scanPons({ fromBlock: 100, toBlock: 100 }, rpc, FINGERPRINT), /reorganized/);
  const empty = await scanPons({}, fixture([]).rpc, FINGERPRINT);
  assert.deepEqual(empty.launches, []);
  assert.equal(empty.toBlock, 100);
});

test("Pons transport allows only reads and suppresses remote error content", async () => {
  let called = false;
  const success = (async (url, init) => {
    called = true;
    assert.equal(url, PONS.rpc);
    assert.equal(init?.redirect, "error");
    assert.deepEqual(JSON.parse(init?.body as string), { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1237" }));
  }) as typeof fetch;
  await assert.rejects(ponsRpc("eth_sendRawTransaction" as never, [], success), /not allowed/);
  assert.equal(called, false);
  assert.equal(await ponsRpc("eth_chainId", [], success), "0x1237");
  for (const content of ["<html>synthetic-private-marker</html>", JSON.stringify("synthetic-private-marker"), JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "synthetic-private-marker" } }), JSON.stringify({ jsonrpc: "2.0", id: 9, result: "0x1" }), "x".repeat(512 * 1024 + 1)]) {
    await assert.rejects(ponsRpc("eth_chainId", [], (async () => new Response(content)) as typeof fetch), error => error instanceof Error && !error.message.includes("synthetic-private-marker"));
  }
  await assert.rejects(ponsRpc("eth_chainId", [], (async () => { throw new Error("synthetic-private-marker"); }) as typeof fetch), /Pons RPC request failed/);
});

test("Pons scan stops at its total request deadline", async (t) => {
  let reads = 0;
  t.mock.method(Date, "now", () => reads++ === 0 ? 0 : 46_000);
  const f = fixture();
  await assert.rejects(scanPons({}, f.rpc, FINGERPRINT), /deadline exceeded/);
  assert.equal(f.calls.length, 0);
});

test("Pons CLI rejects spending flags and stopped units before any network request", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pons-cli-"));
  try {
    const env = { ...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: path.join(root, "fixture.sqlite"), X402_ENV: "development", HOLDCO_REQUIRE_MIGRATION: "0" };
    const bad = spawnSync(process.execPath, ["--import", "tsx", "src/cli-pons.ts", "scan", "--spend"], { env, encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /invalid Pons scan option/);
    for (const status of ["paused", "killed"]) {
      const script = `const {setUnitStatus}=await import('./src/kernel/unit-state.ts');setUnitStatus('markets','${status}','synthetic fixture');globalThis.fetch=()=>{throw new Error('NETWORK_MUST_NOT_RUN')};process.argv=['node','src/cli-pons.ts','scan','--record'];await import('./src/cli-pons.ts');`;
      const blocked = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { env, encoding: "utf8" });
      assert.equal(blocked.status, 1);
      assert.match(blocked.stderr, new RegExp(`unit markets is ${status}`));
      assert.doesNotMatch(blocked.stderr, /NETWORK_MUST_NOT_RUN/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
