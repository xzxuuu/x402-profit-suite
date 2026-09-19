import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { ExactEvmScheme, getDefaultAsset as getEvmDefaultAsset } from "@x402/evm";
import { x402Client } from "@x402/core/client";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import {
  COMPUTE_BUDGET_PROGRAM_ADDRESS,
  getDefaultAsset as getSvmDefaultAsset,
  LIGHTHOUSE_PROGRAM_ADDRESS,
  MEMO_PROGRAM_ADDRESS,
} from "@x402/svm";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { address, getBase64EncodedWireTransaction, getTransactionDecoder } from "@solana/kit";
import { PublicKey, VersionedTransaction, type VersionedMessage } from "@solana/web3.js";
import {
  assertPaymentRequired,
  assertPaymentRequirement,
  assertResourceMatches,
  assertSafeTargetUrl,
  expectedRecipient,
  getNetworkProfile,
  spendControls,
  strictPaymentPolicy,
} from "../scripts/lib/payment-policy.js";
import { assertDestinationAtaExists } from "../scripts/lib/solana.js";
import { guardedFetch, parseBuyerArgs, runBuyer } from "../scripts/lib/buyer.js";
import { safeErrorMessage } from "../scripts/lib/log-safe.js";
import { atomicWriteState, loadLedger, type LedgerState } from "../src/ledger.js";
import { beingHumanPaywall } from "../src/paywall.js";
import { createLimiter } from "../src/ratelimit.js";
import { routeAmount } from "../src/meter.js";
import { summarizeUrl } from "../src/services/summarize.js";
import { assertSafePhantomModification, type SolanaMessageShape } from "../src/client/solana-wallet.js";

const BASE_SEPOLIA_RECIPIENT = "0x2222222222222222222222222222222222222222";
const EVM_ASSET = getEvmDefaultAsset("eip155:84532").asset;

function paymentRequired(overrides: Partial<PaymentRequirements> = {}): PaymentRequired {
  return {
    x402Version: 2,
    resource: { url: "http://localhost:8402/api/test", description: "test" },
    accepts: [{
      scheme: "exact",
      network: "eip155:84532",
      asset: EVM_ASSET,
      amount: "10000",
      payTo: BASE_SEPOLIA_RECIPIENT,
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
      ...overrides,
    }],
  };
}

function baseState(): LedgerState {
  return {
    startedAt: "2026-01-01T00:00:00.000Z",
    startingCapital: 100,
    opsSpent: 0,
    x402Spent: 0,
    tradingPnl: 0,
    sellerEarned: 0,
    bountyEarned: 0,
    freelanceEarned: 0,
    units: { stale: { spent: 999, earned: 999 } },
    trades: [],
    spends: [{ ts: "2026-01-01T00:00:00.000Z", bucket: "ops", amount: 0.02, note: "fixture", unit: "payments" }],
    earns: [{ ts: "2026-01-01T00:00:00.000Z", source: "seller", amount: 0.03, note: "fixture", unit: "data" }],
    halted: false,
  };
}

test("buyer policy rejects malformed, over-cap, wrong-network, wrong-asset, and wrong-recipient terms", () => {
  const profile = getNetworkProfile("base-sepolia");
  const valid = paymentRequired().accepts[0];
  assert.equal(assertPaymentRequirement(valid, profile, BASE_SEPOLIA_RECIPIENT), 10000n);
  assert.throws(() => assertPaymentRequired({ ...paymentRequired(), x402Version: 1 }, new URL("http://localhost:8402/api/test"), profile, BASE_SEPOLIA_RECIPIENT), /version 2/);
  for (const overrides of [
    { amount: "0" },
    { amount: "100001" },
    { amount: "1.5" },
    { network: "eip155:8453" as `eip155:${number}` },
    { asset: "0x3333333333333333333333333333333333333333" },
    { payTo: "0x3333333333333333333333333333333333333333" },
    { scheme: "upto" },
    { maxTimeoutSeconds: 0 },
  ]) {
    assert.throws(() => assertPaymentRequirement({ ...valid, ...overrides }, profile, BASE_SEPOLIA_RECIPIENT));
  }
});

test("target and resource URL policies reject userinfo, non-loopback HTTP, and cross-origin resources", () => {
  assert.doesNotThrow(() => assertSafeTargetUrl("http://localhost:8402/api/test"));
  assert.doesNotThrow(() => assertSafeTargetUrl("https://api.example.test/api/test"));
  for (const url of ["http://example.test/api/test", "http://127.0.0.2/api/test", "https://user:pass@example.test/api/test", "https://api.example.test/api/test#fragment"]) {
    assert.throws(() => assertSafeTargetUrl(url));
  }
  const target = new URL("http://localhost:8402/api/test?x=1");
  assert.doesNotThrow(() => assertResourceMatches(target, "http://localhost:8402/api/test?x=1"));
  assert.throws(() => assertResourceMatches(target, "https://evil.example/api/test?x=1"));
  assert.throws(() => assertResourceMatches(target, "http://localhost:8402/api/other?x=1"));
  assert.throws(() => assertResourceMatches(target, "http://localhost:8402/api/test"));
  assert.throws(() => assertResourceMatches(target, "http://user:pass@localhost:8402/api/test?x=1"));
});

test("CLI requires an explicit network and mainnet spend confirmation", () => {
  assert.throws(() => parseBuyerArgs(["https://api.example.test/api/test"], "evm"), /--network/);
  assert.throws(() => parseBuyerArgs(["https://api.example.test/api/test", "--network", "base", "--spend"], "evm"), /confirm-mainnet/);
  assert.throws(() => parseBuyerArgs(["https://api.example.test/api/test", "--network", "base", "--confirm-mainnet"], "evm"), /--spend/);
  assert.deepEqual(parseBuyerArgs(["https://api.example.test/api/test", "--network", "base-sepolia"], "evm"), {
    url: "https://api.example.test/api/test",
    network: "base-sepolia",
    spend: false,
    confirmMainnet: false,
    method: "GET",
    body: undefined,
  });
});

test("buyer requires an explicitly configured recipient", () => {
  const oldRecipient = process.env.X402_PAY_TO;
  delete process.env.X402_PAY_TO;
  try {
    assert.throws(() => expectedRecipient(getNetworkProfile("base-sepolia")), /missing expected X402_PAY_TO/);
  } finally {
    if (oldRecipient === undefined) delete process.env.X402_PAY_TO;
    else process.env.X402_PAY_TO = oldRecipient;
  }
});

test("buyer refuses redirect responses before a retry", async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 302, headers: { location: "https://evil.example/" } });
  try {
    await assert.rejects(() => guardedFetch("http://localhost:8402/api/test"), /redirect refused/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("Solana requirements require the exact selected cluster", () => {
  const devnet = getNetworkProfile("solana-devnet");
  const requirement: PaymentRequirements = {
    scheme: "exact",
    network: devnet.caip2,
    asset: getSvmDefaultAsset(devnet.caip2).asset,
    amount: "10000",
    payTo: address("11111111111111111111111111111111"),
    maxTimeoutSeconds: 300,
    extra: { feePayer: address("11111111111111111111111111111111") },
  };
  assert.doesNotThrow(() => assertPaymentRequirement(requirement, devnet, requirement.payTo));
  assert.throws(() => assertPaymentRequirement({ ...requirement, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" }, devnet, requirement.payTo), /network/);
});

test("dry run parses a 402 without a signer or paid retry", async () => {
  const oldFetch = globalThis.fetch;
  const oldRecipient = process.env.X402_PAY_TO;
  process.env.X402_PAY_TO = BASE_SEPOLIA_RECIPIENT;
  let calls = 0;
  const required = paymentRequired();
  globalThis.fetch = async () => {
    calls++;
    return new Response("", { status: 402, headers: { "PAYMENT-REQUIRED": encodePaymentRequiredHeader(required) } });
  };
  try {
    await runBuyer("evm", ["http://localhost:8402/api/test", "--network", "base-sepolia"]);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldRecipient === undefined) delete process.env.X402_PAY_TO;
    else process.env.X402_PAY_TO = oldRecipient;
  }
});

test("official EVM client produces a complete x402 v2 envelope and official HTTP encoding round-trips", async () => {
  const signer = {
    address: "0x1111111111111111111111111111111111111111" as `0x${string}`,
    signTypedData: async () => `0x${"22".repeat(65)}` as `0x${string}`,
  };
  const req = paymentRequired();
  const client = x402Client.fromConfig({
    schemes: [{ network: "eip155:84532", client: new ExactEvmScheme(signer) }],
    policies: [strictPaymentPolicy(getNetworkProfile("base-sepolia"), BASE_SEPOLIA_RECIPIENT)],
    spendControls: spendControls(getNetworkProfile("base-sepolia")),
  });
  const payload = await client.createPaymentPayload(req);
  assert.equal(payload.x402Version, 2);
  assert.equal(payload.accepted.network, "eip155:84532");
  assert.equal(typeof payload.payload.authorization, "object");
  assert.equal(typeof payload.payload.signature, "string");
  const header = encodePaymentSignatureHeader(payload);
  const decoded = decodePaymentSignatureHeader(header);
  assert.equal(decoded.x402Version, payload.x402Version);
  assert.deepEqual(decoded.payload, payload.payload);
  assert.deepEqual(decoded.accepted, payload.accepted);
  assert.deepEqual(decoded.resource, payload.resource);
  assert.deepEqual(decoded.extensions ?? {}, payload.extensions ?? {});
});

test("official SVM client produces a v2 transaction payload without live RPC", async () => {
  const oldFetch = globalThis.fetch;
  const network = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" as const;
  const asset = getSvmDefaultAsset(network).asset;
  const payer = address("11111111111111111111111111111111");
  const mintData = new Uint8Array(82);
  mintData[44] = 6;
  mintData[45] = 1;
  const encodedMint = Buffer.from(mintData).toString("base64");
  const required: PaymentRequired = {
    x402Version: 2,
    resource: { url: "http://localhost:8402/api/test", description: "test" },
    accepts: [{
      scheme: "exact",
      network,
      asset,
      amount: "10000",
      payTo: payer,
      maxTimeoutSeconds: 300,
      extra: { feePayer: payer, recentBlockhash: "11111111111111111111111111111111", lastValidBlockHeight: "123" },
    }],
  };
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body ?? "{}")) as { id: string; method: string };
    methods.push(request.method);
    return new Response(JSON.stringify({
      jsonrpc: "2.0",
      id: request.id,
      result: {
        context: { slot: 1 },
        value: { data: [encodedMint, "base64"], executable: false, lamports: 1, owner: TOKEN_PROGRAM_ADDRESS, space: 82 },
      },
    }), { headers: { "content-type": "application/json" } });
  };
  try {
    const signer = {
      address: payer,
      modifyAndSignTransactions: async (transactions: readonly unknown[]) => transactions.map((transaction) => {
        const wire = getBase64EncodedWireTransaction(transaction as never);
        const signed = VersionedTransaction.deserialize(Buffer.from(wire, "base64"));
        const payerIndex = signed.message.staticAccountKeys.findIndex((key) => key.equals(new PublicKey(payer)));
        assert.notEqual(payerIndex, -1);
        signed.signatures[payerIndex] = new Uint8Array(64).fill(1);
        return getTransactionDecoder().decode(signed.serialize()) as never;
      }),
    };
    const client = x402Client.fromConfig({ schemes: [{ network, client: new ExactSvmScheme(signer) }] });
    const payload = await client.createPaymentPayload(required);
    assert.equal(payload.x402Version, 2);
    assert.deepEqual(Object.keys(payload.payload), ["transaction"]);
    assert.equal(typeof payload.payload.transaction, "string");
    const decoded = decodePaymentSignatureHeader(encodePaymentSignatureHeader(payload));
    assert.equal(decoded.x402Version, 2);
    assert.deepEqual(decoded.payload, payload.payload);
    assert.deepEqual(decoded.accepted, payload.accepted);
    assert.deepEqual(decoded.resource, payload.resource);
    assert.deepEqual(methods, ["getAccountInfo"]);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

function phantomMessageFixture(): { before: SolanaMessageShape; after: SolanaMessageShape; payer: PublicKey } {
  const key = (byte: number) => new PublicKey(new Uint8Array(32).fill(byte));
  const feePayer = key(1);
  const payer = key(2);
  const computeBudget = new PublicKey(COMPUTE_BUDGET_PROGRAM_ADDRESS);
  const token = new PublicKey(TOKEN_PROGRAM_ADDRESS);
  const source = key(3);
  const mint = key(4);
  const destination = key(5);
  const memo = new PublicKey(MEMO_PROGRAM_ADDRESS);
  const lighthouse = new PublicKey(LIGHTHOUSE_PROGRAM_ADDRESS);
  const keys = [feePayer, payer, computeBudget, token, source, mint, destination, memo];
  const transferData = Uint8Array.from([12, 0x10, 0x27, 0, 0, 0, 0, 0, 0, 6]);
  const memoData = new TextEncoder().encode("fixture");
  const computeLimit = Uint8Array.from([2, 0x20, 0x4e, 0, 0]);
  const computePrice = Uint8Array.from([3, 1, 0, 0, 0, 0, 0, 0, 0]);
  const before: SolanaMessageShape = {
    version: 0,
    header: { numRequiredSignatures: 2, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 6 },
    recentBlockhash: "11111111111111111111111111111111",
    staticAccountKeys: keys,
    compiledInstructions: [
      { programIdIndex: 2, accountKeyIndexes: [], data: computeLimit },
      { programIdIndex: 2, accountKeyIndexes: [], data: computePrice },
      { programIdIndex: 3, accountKeyIndexes: [4, 5, 6, 1], data: transferData },
      { programIdIndex: 7, accountKeyIndexes: [], data: memoData },
    ],
    addressTableLookups: [],
  };
  const after: SolanaMessageShape = {
    ...before,
    header: { ...before.header, numReadonlyUnsignedAccounts: 7 },
    staticAccountKeys: [...keys, lighthouse],
    compiledInstructions: [
      { programIdIndex: 2, accountKeyIndexes: [], data: Uint8Array.from([2, 0x40, 0x9c, 0, 0]) },
      { programIdIndex: 2, accountKeyIndexes: [], data: Uint8Array.from([3, 2, 0, 0, 0, 0, 0, 0, 0]) },
      { programIdIndex: 3, accountKeyIndexes: [4, 5, 6, 1], data: transferData },
      { programIdIndex: 8, accountKeyIndexes: [], data: Uint8Array.of(1, 2, 3) },
      { programIdIndex: 7, accountKeyIndexes: [], data: memoData },
    ],
    addressTableLookups: [],
  };
  return { before, after, payer };
}

test("Phantom Lighthouse augmentation is accepted only when payment semantics stay fixed", () => {
  const fixture = phantomMessageFixture();
  assert.doesNotThrow(() => assertSafePhantomModification(fixture.before as unknown as VersionedMessage, fixture.after as unknown as VersionedMessage, fixture.payer));

  const lighthouseBeforePayment = phantomMessageFixture();
  const [limit, price, insertedTransfer, lighthouse, insertedMemo] = lighthouseBeforePayment.after.compiledInstructions;
  lighthouseBeforePayment.after = {
    ...lighthouseBeforePayment.after,
    compiledInstructions: [limit!, price!, lighthouse!, insertedTransfer!, insertedMemo!],
  };
  assert.doesNotThrow(() => assertSafePhantomModification(lighthouseBeforePayment.before as unknown as VersionedMessage, lighthouseBeforePayment.after as unknown as VersionedMessage, lighthouseBeforePayment.payer));

  const twoLighthouseBeforePayment = phantomMessageFixture();
  const [limit2, price2, transfer2, lighthouse2, memo2] = twoLighthouseBeforePayment.after.compiledInstructions;
  twoLighthouseBeforePayment.after = {
    ...twoLighthouseBeforePayment.after,
    compiledInstructions: [
      limit2!,
      price2!,
      lighthouse2!,
      { ...lighthouse2!, data: Uint8Array.of(4, 5, 6) },
      transfer2!,
      memo2!,
    ],
  };
  assert.doesNotThrow(() => assertSafePhantomModification(twoLighthouseBeforePayment.before as unknown as VersionedMessage, twoLighthouseBeforePayment.after as unknown as VersionedMessage, twoLighthouseBeforePayment.payer));

  const fourLighthouseVariant = phantomMessageFixture();
  const [limit4, price4, transfer4, lighthouse4, memo4] = fourLighthouseVariant.after.compiledInstructions;
  fourLighthouseVariant.after = {
    ...fourLighthouseVariant.after,
    compiledInstructions: [
      limit4!,
      price4!,
      lighthouse4!,
      { ...lighthouse4!, data: Uint8Array.of(4, 5, 6) },
      { ...lighthouse4!, data: Uint8Array.of(7, 8, 9) },
      transfer4!,
      memo4!,
      { ...lighthouse4!, data: Uint8Array.of(10, 11, 12) },
    ],
  };
  assert.doesNotThrow(() => assertSafePhantomModification(fourLighthouseVariant.before as unknown as VersionedMessage, fourLighthouseVariant.after as unknown as VersionedMessage, fourLighthouseVariant.payer));

  const unknownProgram = phantomMessageFixture();
  unknownProgram.after = {
    ...unknownProgram.after,
    staticAccountKeys: [...unknownProgram.after.staticAccountKeys, new PublicKey(new Uint8Array(32).fill(9))],
    compiledInstructions: [...unknownProgram.after.compiledInstructions, { programIdIndex: 9, accountKeyIndexes: [], data: Uint8Array.of(1) }],
  };
  assert.throws(() => assertSafePhantomModification(unknownProgram.before as unknown as VersionedMessage, unknownProgram.after as unknown as VersionedMessage, unknownProgram.payer), /optional_instruction/);

  const changedTransfer = phantomMessageFixture();
  const transfer = changedTransfer.after.compiledInstructions[2]!;
  changedTransfer.after = {
    ...changedTransfer.after,
    compiledInstructions: changedTransfer.after.compiledInstructions.map((instruction, index) => index === 2 ? { ...instruction, data: Uint8Array.from([12, 0x11, 0x27, 0, 0, 0, 0, 0, 0, 6]) } : instruction),
  };
  assert.notDeepEqual(changedTransfer.after.compiledInstructions[2]!.data, transfer.data);
  assert.throws(() => assertSafePhantomModification(changedTransfer.before as unknown as VersionedMessage, changedTransfer.after as unknown as VersionedMessage, changedTransfer.payer), /wallet_payment_(layout|program|accounts|data)|optional_instruction/);

  const changedSignerHeader = phantomMessageFixture();
  changedSignerHeader.after = {
    ...changedSignerHeader.after,
    header: { ...changedSignerHeader.after.header, numReadonlySignedAccounts: 1 },
  };
  assert.throws(() => assertSafePhantomModification(changedSignerHeader.before as unknown as VersionedMessage, changedSignerHeader.after as unknown as VersionedMessage, changedSignerHeader.payer), /header_signed/);
});

test("Solana seller ATA absence aborts the read-only preflight", async () => {
  const oldFetch = globalThis.fetch;
  const network = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" as const;
  const profile = getNetworkProfile("solana-devnet");
  const payer = address("11111111111111111111111111111111");
  const mintData = new Uint8Array(82);
  mintData[44] = 6;
  mintData[45] = 1;
  const encodedMint = Buffer.from(mintData).toString("base64");
  let calls = 0;
  const encodings: unknown[] = [];
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body ?? "{}")) as { id: string; method: string; params?: unknown[] };
    calls++;
    encodings.push((request.params?.[1] as { encoding?: unknown } | undefined)?.encoding);
    const value = calls === 1
      ? { data: [encodedMint, "base64"], executable: false, lamports: 1, owner: TOKEN_PROGRAM_ADDRESS, space: 82 }
      : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { context: { slot: 1 }, value } }), { headers: { "content-type": "application/json" } });
  };
  try {
    await assert.rejects(() => assertDestinationAtaExists(profile, {
      scheme: "exact",
      network,
      asset: getSvmDefaultAsset(network).asset,
      amount: "10000",
      payTo: payer,
      maxTimeoutSeconds: 300,
      extra: { feePayer: payer },
    }), /not provisioned/);
    assert.equal(calls, 2);
    assert.deepEqual(encodings, ["base64", "base64"]);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("official fetch wrapper preserves POST method and body while adding the payment header", async () => {
  const oldFetch = globalThis.fetch;
  const required = paymentRequired();
  const seen: { method: string; body: string; payment: string | null }[] = [];
  let call = 0;
  globalThis.fetch = async (input) => {
    const request = input instanceof Request ? input : new Request(input);
    seen.push({ method: request.method, body: await request.clone().text(), payment: request.headers.get("PAYMENT-SIGNATURE") });
    call++;
    if (call === 1) return new Response("", { status: 402, headers: { "PAYMENT-REQUIRED": encodePaymentRequiredHeader(required) } });
    return new Response("ok", { status: 200 });
  };
  try {
    const fakeClient = {
      createPaymentPayload: async (value: PaymentRequired) => ({
        x402Version: 2,
        resource: value.resource,
        accepted: value.accepts[0],
        payload: { signature: "synthetic" },
      }),
      handlePaymentResponse: async () => undefined,
    };
    const { wrapFetchWithPayment } = await import("@x402/fetch");
    const wrapped = wrapFetchWithPayment(guardedFetch, fakeClient as never);
    const response = await wrapped("http://localhost:8402/api/test", { method: "POST", body: "{\"urls\":[\"https://example.test\"]}", headers: { "Content-Type": "application/json" } });
    assert.equal(response.status, 200);
    assert.deepEqual(seen.map(({ method, body }) => ({ method, body })), [
      { method: "POST", body: "{\"urls\":[\"https://example.test\"]}" },
      { method: "POST", body: "{\"urls\":[\"https://example.test\"]}" },
    ]);
    assert.match(seen[1].payment ?? "", /^[A-Za-z0-9+/]+=*$/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("ledger seed, empty-volume, existing-file, and atomic failure paths do not return stale units", () => {
  const root = mkdtempSync(path.join(tmpdir(), "x402-ledger-test-"));
  try {
    const seed = path.join(root, "seed.json");
    const live = path.join(root, "ledger.json");
    const seedState = baseState();
    writeFileSync(seed, JSON.stringify(seedState));
    const fromSeed = loadLedger({ ledgerPath: pathToFileURL(live), seedPath: pathToFileURL(seed) });
    assert.deepEqual(fromSeed.units, { payments: { spent: 0.02, earned: 0 }, data: { spent: 0, earned: 0.03 } });
    assert.deepEqual(JSON.parse(readFileSync(live, "utf8")).units, fromSeed.units);

    const existing = baseState();
    existing.units = { stale: { spent: 1000, earned: 1000 } };
    writeFileSync(live, JSON.stringify(existing));
    const fromExisting = loadLedger({ ledgerPath: pathToFileURL(live), seedPath: pathToFileURL(seed) });
    assert.deepEqual(fromExisting.units, { payments: { spent: 0.02, earned: 0 }, data: { spent: 0, earned: 0.03 } });
    assert.deepEqual(JSON.parse(readFileSync(live, "utf8")).units, fromExisting.units);

    const emptyLive = path.join(root, "empty", "ledger.json");
    const empty = loadLedger({ ledgerPath: pathToFileURL(emptyLive), seedPath: pathToFileURL(path.join(root, "missing-seed.json")) });
    assert.deepEqual(empty.units, {});
    assert.equal(existsSync(emptyLive), true);

    assert.throws(() => atomicWriteState(baseState(), pathToFileURL(path.join(root, "missing", "ledger.json"))));

    const failingLive = path.join(root, "failing", "ledger.json");
    mkdirSync(path.dirname(failingLive), { recursive: true });
    writeFileSync(failingLive, JSON.stringify(baseState()));
    mkdirSync(failingLive.replace(/\.json$/, ".tmp.json"));
    assert.throws(() => loadLedger({ ledgerPath: pathToFileURL(failingLive), seedPath: pathToFileURL(seed) }));
    assert.deepEqual(JSON.parse(readFileSync(failingLive, "utf8")).units, { stale: { spent: 999, earned: 999 } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("record guards reject invalid values before touching the real ledger", async () => {
  const { recordSpend, recordEarn } = await import("../src/ledger.js");
  assert.throws(() => recordSpend("invalid" as never, 1, "fixture"));
  assert.throws(() => recordSpend("ops", Number.NaN, "fixture"));
  assert.throws(() => recordSpend("ops", -1, "fixture"));
  assert.throws(() => recordSpend("ops", 0.001, "fixture"));
  assert.throws(() => recordSpend("ops", 1, "fixture", "not-a-unit"));
  assert.throws(() => recordEarn("invalid" as never, 1, "fixture"));
  assert.throws(() => recordEarn("seller", Number.POSITIVE_INFINITY, "fixture"));
  assert.throws(() => recordEarn("seller", 1, "fixture", "not-a-unit"));
});

test("SSRF literal and private-range bypass classes stop before fetch", async () => {
  const oldFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error("fetch must not be reached for blocked targets");
  };
  const blocked = [
    "http://169.254.169.254/",
    "http://10.0.0.1/",
    "http://localhost:8080/",
    "http://192.168.1.1/",
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://0177.0.0.1/",
    "http://2130706433/",
    "http://[ff02::1]/",
    "http://100.64.0.1/",
  ];
  try {
    for (const target of blocked) await assert.rejects(() => summarizeUrl(target), /private|dns|invalid/);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("meter price lookup retains the HTTP method", () => {
  const prices = { "GET /api/github-stats": "$0.02", "POST /api/summarize-batch": "$0.10" };
  assert.equal(routeAmount("GET /api/github-stats", prices), 0.02);
  assert.equal(routeAmount("POST /api/summarize-batch", prices), 0.1);
  assert.equal(routeAmount("/api/github-stats", prices), 0);
});

test("rate limiter stores are isolated and bounded", () => {
  const first = createLimiter(1, 60_000, 2);
  const second = createLimiter(1, 60_000, 2);
  const calls: string[] = [];
  const request = (ip: string) => ({ ip });
  const response = () => ({ status: (code: number) => ({ json: () => calls.push(`blocked:${code}`) }) });
  const next = () => calls.push("next");

  first(request("same"), response(), next);
  first(request("same"), response(), next);
  second(request("same"), response(), next);
  assert.deepEqual(calls, ["next", "blocked:429", "next"]);

  const bounded = createLimiter(1, 60_000, 2);
  bounded(request("one"), response(), next);
  bounded(request("two"), response(), next);
  bounded(request("three"), response(), next);
  bounded(request("one"), response(), next);
  assert.equal(calls.at(-1), "next");
});

test("secret-bearing diagnostics are redacted and production is statically fail-closed", () => {
  const message = safeErrorMessage("EVM_PRIVATE_KEY=0x" + "a".repeat(64) + " Bearer abcdefghijklmnopqrstuvwxyz");
  assert.doesNotMatch(message, /0x[a-f0-9]{64}/i);
  assert.doesNotMatch(message, /Bearer\s+abcdefghijklmnopqrstuvwxyz/i);

  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const configSource = readFileSync(path.join(root, "src/config.ts"), "utf8");
  const serverSource = readFileSync(path.join(root, "src/server.ts"), "utf8");
  assert.match(configSource, /rawEnv !== "development" && rawEnv !== "production"/);
  assert.match(serverSource, /if \(ENV === "production"\) \{[\s\S]*process\.exit\(1\)/);
  assert.match(serverSource, /app\.get\("\/api\/summarize", handleSummarize\)/);
  assert.match(serverSource, /if \(!HAS_SELLER_KEYS\) \{[\s\S]*if \(ENV === "production"\)/);
});

test("shipped browser assets have no runtime CDN, inline executable script, or unsafe HTML sink", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const indexHtml = readFileSync(path.join(root, "public/index.html"), "utf8");
  const loginHtml = readFileSync(path.join(root, "public/login.html"), "utf8");
  const opsHtml = readFileSync(path.join(root, "public/ops/index.html"), "utf8");
  const portfolioSource = readFileSync(path.join(root, "public/ops/portfolio.js"), "utf8");
  const workSource = readFileSync(path.join(root, "public/ops/work.js"), "utf8");
  const revenueSource = readFileSync(path.join(root, "public/ops/revenue.js"), "utf8");
  const evidenceSource = readFileSync(path.join(root, "public/ops/evidence.js"), "utf8");
  const activitySource = readFileSync(path.join(root, "public/ops/activity.js"), "utf8");
  assert.doesNotMatch(readFileSync(path.join(root, "public/ops/system.js"), "utf8"), /innerHTML|document\.write|javascript:|https:\/\/cdn/);
  assert.doesNotMatch(activitySource, /innerHTML|document\.write|javascript:|https:\/\/cdn/);
  assert.doesNotMatch(evidenceSource, /innerHTML|document\.write|javascript:|https:\/\/cdn/);
  const indexSource = readFileSync(path.join(root, "src/client/index.ts"), "utf8");
  const paywallSource = readFileSync(path.join(root, "src/client/paywall.ts"), "utf8");
  const paywallServerSource = readFileSync(path.join(root, "src/paywall.ts"), "utf8");
  const serverSource = readFileSync(path.join(root, "src/server.ts"), "utf8");
  const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
  const gitignore = readFileSync(path.join(root, ".gitignore"), "utf8");
  const dockerignore = readFileSync(path.join(root, ".dockerignore"), "utf8");
  const indexBundle = readFileSync(path.join(root, "public/index.js"), "utf8");
  const paywallBundle = readFileSync(path.join(root, "public/paywall.js"), "utf8");
  assert.doesNotMatch(indexHtml, /<script/i);
  assert.doesNotMatch(loginHtml, /<script/i);
  assert.match(loginHtml, /href="\/admin\/"/);
  assert.match(opsHtml, /<script src="ops\.js\?v=[a-z0-9]+" defer><\/script>/);
  assert.doesNotMatch(opsHtml, /<script(?! src=)[^>]*>/i);
  assert.doesNotMatch(portfolioSource, /innerHTML|document\.write|javascript:|cdn\.jsdelivr/);
  assert.doesNotMatch(workSource, /innerHTML|document\.write|javascript:|cdn\.jsdelivr/);
  assert.doesNotMatch(revenueSource, /innerHTML|document\.write|javascript:|cdn\.jsdelivr/);
  assert.doesNotMatch(`${indexSource}\n${paywallSource}\n${indexBundle}\n${paywallBundle}`, /cdn\.jsdelivr|javascript:/i);
  assert.doesNotMatch(`${indexBundle}\n${paywallBundle}`, /CDP_API_KEY|EVM_PRIVATE_KEY|SOL_PAYER_KEY|process\.env/);
  assert.doesNotMatch(indexSource, /innerHTML/);
  assert.doesNotMatch(paywallSource, /innerHTML|document\.write/);
  assert.match(paywallSource, /textContent/);
  assert.match(paywallSource, /wrapFetchWithPayment\(guardedBrowserFetch, client\)/);
  assert.match(paywallSource, /decodePaymentRequiredHeader/);
  assert.match(paywallSource, /decodePaymentResponseHeader/);
  assert.match(paywallSource, /safePaymentFailureReason/);
  assert.match(paywallSource, /protocolCode/);
  assert.match(paywallSource, /readMintDecimals/);
  assert.match(paywallSource, /readTokenAccount/);
  assert.match(paywallSource, /readU64Le/);
  assert.doesNotMatch(paywallSource, /unpackMint|unpackAccount|getTokenAccountBalance/);
  assert.doesNotMatch(paywallSource, /getTokenAccountBalance/);
  assert.match(paywallSource, /modifyAndSignTransactions: async/);
  assert.match(paywallSource, /getTransactionDecoder\(\)\.decode/);
  assert.match(paywallSource, /assertSafePhantomModification/);
  assert.doesNotMatch(paywallSource, /signTransactions:/);
  assert.doesNotMatch(paywallSource, /signedTransaction\.message\.staticAccountKeys\.findIndex/);
  assert.match(paywallSource, /facilitator_verify_failed/);
  assert.doesNotMatch(paywallSource, /encodePaymentSignatureHeader|retryOptions\(/);
  assert.match(paywallSource, /payment failed without a protocol reason/);
  assert.match(paywallServerSource, /expectedRecipients/);
  assert.match(serverSource, /script-src 'self';/);
  assert.match(serverSource, /Access-Control-Expose-Headers.*PAYMENT-RESPONSE/);
  assert.match(serverSource, /onSettleFailure/);
  assert.match(serverSource, /onVerifyFailure/);
  assert.match(serverSource, /"invalidReason" in error/);
  assert.match(serverSource, /protocolCode/);
  assert.ok(serverSource.indexOf('app.use("/api/", (req, res, next) =>') < serverSource.indexOf("await armX402();"));
  assert.ok(serverSource.indexOf('app.use("/api/", apiLimiter);') < serverSource.indexOf("await armX402();"));
  assert.match(paywallSource, /\[SOLANA_MAINNET\]: "https:\/\/solana-rpc\.publicnode\.com"/);
  assert.match(paywallSource, /ExactSvmScheme\(phantomSigner\(provider, payer\), \{ rpcUrl: solanaRpcUrl\(req\.network\) \}\)/);
  assert.match(paywallSource, /window\.phantom\?\.solana \?\? window\.solana/);
  assert.match(serverSource, /connect-src 'self' https:\/\/solana-rpc\.publicnode\.com https:\/\/api\.devnet\.solana\.com/);
  assert.doesNotMatch(serverSource, /connect-src[^;]*api\.mainnet-beta\.solana\.com/);
  assert.doesNotMatch(serverSource, /script-src[^\n]*cdn\.jsdelivr/);
  assert.doesNotMatch(serverSource, /script-src\s+[^;]*unsafe-inline/);
  assert.match(dockerfile, /COPY scripts \.\/scripts/);
  assert.match(dockerfile, /COPY data\/ledger\.json \.\/data-seed\/ledger\.json/);
  assert.doesNotMatch(dockerfile, /COPY data \.\/data-seed/);
  assert.match(dockerfile, /if \[ -f \/app\/data\/holdco\.sqlite \]; then :;/);
  assert.match(dockerfile, /elif \[ -f \/app\/data\/ledger\.json \]; then/);
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
  assert.match(dockerignore, /^\.env\.\*$/m);
  assert.match(dockerignore, /^!\.env\.example$/m);

  const manifest = JSON.parse(readFileSync(path.join(root, "public/wallet-bundles.json"), "utf8"));
  for (const [name, metadata] of Object.entries(manifest.assets as Record<string, { sha256: string; bytes: number }>)) {
    const bytes = readFileSync(path.join(root, "public", name));
    assert.equal(bytes.byteLength, metadata.bytes);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), metadata.sha256);
  }
});

test("paywall HTML keeps hostile requirement strings inert", () => {
  const html = beingHumanPaywall.generateHtml({
    x402Version: 2,
    resource: { url: "https://api.example.test/api/test", description: "</p><script>alert(1)</script>" },
    accepts: [{
      scheme: "exact",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      amount: "10000",
      payTo: "0x2222222222222222222222222222222222222222",
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    }],
  });
  assert.match(html, /<script type="application\/json" id="x402-payment-required">/);
  assert.match(html, /\\u003cscript\\u003e/);
  assert.match(html, /<script src="\/paywall\.js" defer><\/script>/);
  assert.match(html, /Connect &amp; pay \$0\.01 \(Base\)/);
  assert.doesNotMatch(html, /Pay with Solana|paysol/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});
