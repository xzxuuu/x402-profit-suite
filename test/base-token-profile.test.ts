import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  BASE_READ_METHODS,
  BASE_TOKEN_PROFILE,
  baseTokenProfileRpc,
  profileBaseErc20,
  type BaseReadMethod,
  type ReadRpc,
} from "../src/research/base-token-profile.js";

const TOKEN = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const IMPL = "0x3333333333333333333333333333333333333333";
const BEACON = "0x4444444444444444444444444444444444444444";
const ADMIN = "0x5555555555555555555555555555555555555555";
const BLOCK = 12_345;
const BLOCK_TAG = `0x${BLOCK.toString(16)}`;
const HASH_A = `0x${"a".repeat(64)}`;
const HASH_B = `0x${"b".repeat(64)}`;
const CODE = "0x60006000";
const CODE_SHA256 = createHash("sha256").update(Buffer.from(CODE.slice(2), "hex")).digest("hex");
const SELECTOR = BASE_TOKEN_PROFILE.selectors;

function word(value: bigint | number): string {
  return BigInt(value).toString(16).padStart(64, "0");
}

function dynamicString(value: string): string {
  const bytes = Buffer.from(value, "utf8");
  const padded = Buffer.concat([bytes, Buffer.alloc((32 - bytes.length % 32) % 32)]);
  return `0x${word(32n)}${word(bytes.length)}${padded.toString("hex")}`;
}

function addressWord(value: string): string {
  return `0x${"0".repeat(24)}${value.slice(2).toLowerCase()}`;
}

interface FixtureOptions {
  chainId?: unknown;
  blockNumber?: unknown;
  code?: unknown;
  implementationSlot?: unknown;
  beaconSlot?: unknown;
  adminSlot?: unknown;
  failSelectors?: string[];
  callResults?: Record<string, unknown>;
  reorg?: boolean;
}

function fixture(options: FixtureOptions = {}) {
  const requests: Array<{ method: BaseReadMethod; params: unknown[] }> = [];
  let headers = 0;
  const rpc: ReadRpc = async (method, params) => {
    requests.push({ method, params });
    if (method === "eth_chainId") return options.chainId ?? "0x2105";
    if (method === "eth_blockNumber") return options.blockNumber ?? BLOCK_TAG;
    if (method === "eth_getBlockByNumber") {
      headers += 1;
      return { number: BLOCK_TAG, hash: options.reorg && headers > 1 ? HASH_B : HASH_A, timestamp: "0x69000000" };
    }
    if (method === "eth_getCode") return options.code ?? CODE;
    if (method === "eth_getStorageAt") {
      if (params[1] === BASE_TOKEN_PROFILE.eip1967BeaconSlot) return options.beaconSlot ?? `0x${"0".repeat(64)}`;
      if (params[1] === BASE_TOKEN_PROFILE.eip1967AdminSlot) return options.adminSlot ?? `0x${"0".repeat(64)}`;
      return options.implementationSlot ?? addressWord(IMPL);
    }
    if (method === "eth_call") {
      const call = params[0] as { data: string };
      if (options.failSelectors?.includes(call.data)) throw new Error("synthetic revert payload must not escape");
      if (options.callResults && Object.hasOwn(options.callResults, call.data)) return options.callResults[call.data];
      if (call.data === SELECTOR.name) return dynamicString("Fixture Token");
      if (call.data === SELECTOR.symbol) return dynamicString("FIX");
      if (call.data === SELECTOR.decimals) return `0x${word(18)}`;
      if (call.data === SELECTOR.totalSupply) return `0x${word(9876543210123456789n)}`;
      if (call.data === SELECTOR.owner) return addressWord(OWNER);
    }
    throw new Error("fixture received a method outside its allowlist");
  };
  return { rpc, requests };
}

test("profiles a token from read-only calls pinned to one Base block", async () => {
  const f = fixture();
  const observedAt = new Date("2026-09-20T10:00:00.000Z");
  const profile = await profileBaseErc20(TOKEN.toUpperCase().replace("0X", "0x"), { rpc: f.rpc, now: () => observedAt });

  assert.equal(profile.chainId, 8453);
  assert.equal(profile.address, TOKEN);
  assert.equal(profile.observedAt, observedAt.toISOString());
  assert.equal(profile.block.number, BLOCK);
  assert.equal(profile.block.hash, HASH_A);
  assert.equal(profile.runtimeCode.byteLength, 4);
  assert.equal(profile.runtimeCode.sha256, CODE_SHA256);
  assert.deepEqual(profile.name, { status: "known", value: "Fixture Token" });
  assert.deepEqual(profile.symbol, { status: "known", value: "FIX" });
  assert.deepEqual(profile.decimals, { status: "known", value: 18 });
  assert.deepEqual(profile.totalSupplyAtomic, { status: "known", value: "9876543210123456789" });
  assert.deepEqual(profile.owner, { status: "known", value: OWNER });
  assert.deepEqual(profile.eip1967Implementation, { status: "known", value: { slotValue: addressWord(IMPL), address: IMPL } });
  assert.deepEqual(profile.eip1967Beacon, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.deepEqual(profile.eip1967Admin, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.equal(profile.limitations.length >= 7, true);
  assert.deepEqual([...new Set(f.requests.map(({ method }) => method))].sort(), [...BASE_READ_METHODS].sort());
  for (const request of f.requests) {
    if (request.method === "eth_getCode") assert.deepEqual(request.params, [TOKEN, BLOCK_TAG]);
    if (request.method === "eth_getStorageAt") {
      assert.deepEqual(request.params, [TOKEN, request.params[1], BLOCK_TAG]);
      assert.equal([BASE_TOKEN_PROFILE.eip1967ImplementationSlot, BASE_TOKEN_PROFILE.eip1967BeaconSlot, BASE_TOKEN_PROFILE.eip1967AdminSlot].includes(request.params[1] as never), true);
    }
    if (request.method === "eth_call") {
      assert.deepEqual(request.params[0], { to: TOKEN, data: (request.params[0] as { data: string }).data });
      assert.equal(Object.values(SELECTOR).includes((request.params[0] as { data: string }).data as never), true);
      assert.equal(request.params[1], BLOCK_TAG);
    }
  }
  assert.equal(f.requests.filter(({ method }) => method === "eth_getBlockByNumber").length, 2);
  assert.equal(f.requests.length, 13, "one profile must stay within the documented 13-call maximum");
});

test("observes a beacon candidate only as a raw pinned slot value", async () => {
  const f = fixture({ implementationSlot: `0x${"0".repeat(64)}`, beaconSlot: addressWord(BEACON) });
  const profile = await profileBaseErc20(TOKEN, { rpc: f.rpc });
  assert.deepEqual(profile.eip1967Implementation, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.deepEqual(profile.eip1967Beacon, { status: "known", value: { slotValue: addressWord(BEACON), address: BEACON } });
  const storageReads = f.requests.filter(({ method }) => method === "eth_getStorageAt");
  assert.deepEqual(storageReads.map(({ params }) => params[1]), [BASE_TOKEN_PROFILE.eip1967ImplementationSlot, BASE_TOKEN_PROFILE.eip1967BeaconSlot, BASE_TOKEN_PROFILE.eip1967AdminSlot]);
  assert.ok(storageReads.every(({ params }) => params[2] === BLOCK_TAG));
});

test("observes an EIP-1967 admin address only as a raw pinned slot value", async () => {
  const f = fixture({ adminSlot: addressWord(ADMIN) });
  const profile = await profileBaseErc20(TOKEN, { rpc: f.rpc });
  assert.deepEqual(profile.eip1967Admin, { status: "known", value: { slotValue: addressWord(ADMIN), address: ADMIN } });
  const adminReads = f.requests.filter(({ method, params }) => method === "eth_getStorageAt" && params[1] === BASE_TOKEN_PROFILE.eip1967AdminSlot);
  assert.equal(adminReads.length, 1);
  assert.deepEqual(adminReads[0]?.params, [TOKEN, BASE_TOKEN_PROFILE.eip1967AdminSlot, BLOCK_TAG]);
});

test("rejects malformed, zero, and non-string token addresses without an RPC read", async () => {
  const f = fixture();
  for (const bad of ["", "0x1234", `0x${"0".repeat(40)}`, `0x${"g".repeat(40)}`, null, 7]) {
    await assert.rejects(profileBaseErc20(bad as string, { rpc: f.rpc }), /non-zero 20-byte hex address/);
  }
  assert.equal(f.requests.length, 0);
});

test("rejects wrong chain, malformed core RPC data, and empty runtime code", async () => {
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ chainId: "0x1" }).rpc }), /chain mismatch/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ code: "0x" }).rpc }), /no runtime code/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ code: "0x123" }).rpc }), /malformed or exceeded/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ blockNumber: "0x00" }).rpc }), /malformed or exceeded/);
});

test("represents failed and unsupported token methods as unknown, never as invented zero values", async () => {
  const f = fixture({
    failSelectors: [SELECTOR.symbol, SELECTOR.owner],
    callResults: { [SELECTOR.name]: "0x", [SELECTOR.totalSupply]: "0x" },
    implementationSlot: `0x${"0".repeat(64)}`,
  });
  const profile = await profileBaseErc20(TOKEN, { rpc: f.rpc });
  assert.deepEqual(profile.name, { status: "unknown", reason: "unsupported_or_empty" });
  assert.deepEqual(profile.symbol, { status: "unknown", reason: "rpc_error" });
  assert.deepEqual(profile.decimals, { status: "known", value: 18 });
  assert.deepEqual(profile.totalSupplyAtomic, { status: "unknown", reason: "unsupported_or_empty" });
  assert.deepEqual(profile.owner, { status: "unknown", reason: "rpc_error" });
  assert.deepEqual(profile.eip1967Implementation, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.deepEqual(profile.eip1967Beacon, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.deepEqual(profile.eip1967Admin, { status: "known", value: { slotValue: `0x${"0".repeat(64)}`, address: null } });
  assert.notDeepEqual(profile.totalSupplyAtomic, { status: "known", value: "0" });
});

test("supports legacy bytes32 name and symbol values but rejects malformed ABI data", async () => {
  const bytes32Text = (text: string) => `0x${Buffer.from(text, "utf8").toString("hex").padEnd(64, "0")}`;
  const profile = await profileBaseErc20(TOKEN, { rpc: fixture({ callResults: { [SELECTOR.name]: bytes32Text("Old Name"), [SELECTOR.symbol]: bytes32Text("OLD") } }).rpc });
  assert.deepEqual(profile.name, { status: "known", value: "Old Name" });
  assert.deepEqual(profile.symbol, { status: "known", value: "OLD" });

  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ callResults: { [SELECTOR.decimals]: "0x01" } }).rpc }), /malformed or exceeded/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ callResults: { [SELECTOR.name]: "0xzz" } }).rpc }), /malformed or exceeded/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ callResults: { [SELECTOR.decimals]: `0x${word(256)}` } }).rpc }), /malformed or exceeded/);
});

test("rejects block-hash changes and mismatched block headers rather than mixing observations", async () => {
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture({ reorg: true }).rpc }), /reorganized/);
  const wrongHeader: ReadRpc = async (method, params) => {
    const f = fixture();
    if (method === "eth_chainId") return "0x2105";
    if (method === "eth_blockNumber") return BLOCK_TAG;
    if (method === "eth_getBlockByNumber") return { number: "0x1", hash: HASH_A, timestamp: "0x69000000" };
    return f.rpc(method, params);
  };
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: wrongHeader }), /malformed or exceeded/);
});

test("bounds injected RPC timeouts and never exposes the underlying error", async () => {
  const timeoutRpc: ReadRpc = async () => new Promise(() => {});
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: timeoutRpc, timeoutMs: 50 }), /Base RPC call failed/);
  await assert.rejects(profileBaseErc20(TOKEN, { rpc: fixture().rpc, timeoutMs: 20 }), /outside the allowed range/);
});

test("transport pins the endpoint, rejects arbitrary methods and call selectors, and bounds malformed responses", async () => {
  let called = false;
  const fetcher = (async (url, init) => {
    called = true;
    assert.equal(url, BASE_TOKEN_PROFILE.rpcUrl);
    assert.equal(init?.redirect, "error");
    assert.deepEqual(JSON.parse(init?.body as string), { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x2105" }));
  }) as typeof fetch;
  assert.equal(await baseTokenProfileRpc("eth_chainId", [], fetcher), "0x2105");
  assert.equal(called, true);
  called = false;
  await assert.rejects(baseTokenProfileRpc("eth_sendTransaction" as BaseReadMethod, [], fetcher), /method is not allowed/);
  await assert.rejects(baseTokenProfileRpc("eth_call", [{ to: TOKEN, data: "0xa9059cbb" }, BLOCK_TAG], fetcher), /parameters are invalid/);
  await assert.rejects(baseTokenProfileRpc("eth_getStorageAt", [TOKEN, "0x0", BLOCK_TAG], fetcher), /parameters are invalid/);
  assert.equal(called, false);

  for (const response of [
    new Response("not-json"),
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 9, result: "0x2105" })),
    new Response("x".repeat(BASE_TOKEN_PROFILE.maxResponseBytes + 1)),
    new Response(null, { status: 302, headers: { location: "https://attacker.invalid/" } }),
  ]) {
    await assert.rejects(baseTokenProfileRpc("eth_chainId", [], (async () => response) as typeof fetch), /Base RPC/);
  }
  await assert.rejects(
    baseTokenProfileRpc("eth_chainId", [], (async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: "malformed" }))) as typeof fetch),
    /malformed or exceeded/,
  );
});

test("all declared limitations are explicit and no signing or execution method is exposed", () => {
  assert.equal(BASE_READ_METHODS.includes("eth_sendRawTransaction" as never), false);
  assert.equal(BASE_READ_METHODS.includes("eth_sendTransaction" as never), false);
  const fixtureMethods = BASE_READ_METHODS.join(" ");
  assert.doesNotMatch(fixtureMethods, /wallet|sign|transfer|swap|approve|send/i);
  assert.match(BASE_TOKEN_PROFILE.rpcUrl, /^https:\/\/mainnet\.base\.org$/);
});
