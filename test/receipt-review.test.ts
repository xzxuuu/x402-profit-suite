import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { earningIdentities, earningFingerprint, receiptReviewQueue, receiptClassificationSummary } from "../src/kernel/receipt-classifications.js";
import { classifyRecordedReceipt, type ReceiptReviewInput } from "../src/kernel/receipt-review.js";
import { parseReceiptCommand } from "../src/kernel/receipt-command.js";
import { verifyBaseSettlement, BASE_USDC, TRANSFER_TOPIC } from "../src/kernel/base-settlement.js";
import { isKnownOwnerTestPayerHash } from "../src/kernel/reviewed-receipts.js";

const tx = `0x${"a".repeat(64)}`, blockHash = `0x${"b".repeat(64)}`;
const recipient = `0x${"2".repeat(40)}`, payer = `0x${"1".repeat(40)}`;
const topic = (address: string) => `0x${address.slice(2).padStart(64, "0")}`;
function rpcFixture(change?: (method: string, params: any[], result: any) => any) {
  const methods: string[] = [];
  const fetcher = (async (_url: any, options: any) => {
    const {method, params} = JSON.parse(options.body); methods.push(method);
    let result: any;
    if (method === "eth_chainId") result = "0x2105";
    else if (method === "eth_getTransactionReceipt") result = {transactionHash: tx, status: "0x1", blockNumber: "0x64", blockHash, logs: [{address: BASE_USDC, topics: [TRANSFER_TOPIC, topic(payer), topic(recipient)], data: `0x${(20000n).toString(16).padStart(64, "0")}`, logIndex: "0x3", removed: false}]};
    else if (method === "eth_getBlockByNumber") result = params[0] === "finalized" ? {number: "0x65"} : {number: "0x64", hash: blockHash};
    else throw new Error("unexpected RPC method");
    return {ok: true, json: async () => ({result: change ? change(method, params, result) : result})};
  }) as typeof fetch;
  return {fetcher, methods};
}
function input(id = "receipt-one", currency = "USDC"): ReceiptReviewInput {
  const db = getDatabase();
  db.prepare("UPDATE units SET status='active' WHERE id='payments'").run();
  db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES (?, '2026-09-19T00:00:00Z', 'seller', 20000, 'private fixture note', 'payments', ?)").run(id, currency);
  const earning = earningIdentities(db).find(row => row.id === id)!;
  return {earnId: id, fingerprint: earningFingerprint(earning), category: "external_customer", txHash: tx, attributionConfirmed: true, independentPayerConfirmed: true};
}

test("local review verifies finalized exact settlement, appends once, and never posts accounting", async () => {
  resetDatabaseForTests(); const db = getDatabase(), value = input(), rpc = rpcFixture();
  const earns = db.prepare("SELECT * FROM earns").all(), journals = db.prepare("SELECT * FROM journal_lines").all();
  const result = await classifyRecordedReceipt(db, value, recipient, rpc.fetcher);
  assert.equal(result.settlementRef, `eip155:8453:${tx}:3`);
  const changes = db.prepare("SELECT total_changes() AS n").get();
  assert.deepEqual(await classifyRecordedReceipt(db, value, recipient, rpc.fetcher), result);
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), changes);
  assert.deepEqual(db.prepare("SELECT * FROM earns").all(), earns);
  assert.deepEqual(db.prepare("SELECT * FROM journal_lines").all(), journals);
  assert.ok(rpc.methods.every(method => ["eth_chainId", "eth_getTransactionReceipt", "eth_getBlockByNumber"].includes(method)));
  assert.equal(receiptReviewQueue(db).total, 0);
  assert.equal(receiptClassificationSummary(db).eligibleExternalUsdc, "0.020000");
});

test("RPC rejects wrong chain, failed/ambiguous receipt, wrong token/recipient, malformed logs, cap and nonfinality", async () => {
  const changes = [
    (m: string, _p: any[], r: any) => m === "eth_chainId" ? "0x1" : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, status: "0x0"} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, transactionHash: `0x${"c".repeat(64)}`} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [...r.logs, ...r.logs]} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], address: payer}]} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], topics: [TRANSFER_TOPIC, topic(payer), topic(payer)]}]} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], removed: true}]} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], data: "0x1"}]} : r,
    (m: string, _p: any[], r: any) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], data: `0x${(100001n).toString(16).padStart(64,"0")}`}]} : r,
    (m: string, p: any[], r: any) => m === "eth_getBlockByNumber" && p[0] === "finalized" ? {number: "0x63"} : r,
    (m: string, p: any[], r: any) => m === "eth_getBlockByNumber" && p[0] !== "finalized" ? {...r, hash: `0x${"c".repeat(64)}`} : r,
  ];
  for (const change of changes) await assert.rejects(verifyBaseSettlement(tx, recipient, rpcFixture(change).fetcher));
});

test("stale fingerprints, unsupported currencies and missing attestations stop before network access", async () => {
  resetDatabaseForTests(); const db = getDatabase(), value = input(), rpc = rpcFixture();
  for (const modified of [{...value, fingerprint: "f".repeat(64)}, {...value, attributionConfirmed: false}, {...value, independentPayerConfirmed: false}, {...value, category: "owner_test" as const}]) await assert.rejects(classifyRecordedReceipt(db, modified, recipient, rpc.fetcher));
  await assert.rejects(classifyRecordedReceipt(db, input("usd", "USD"), recipient, rpc.fetcher), /Base USDC/);
  db.prepare("UPDATE units SET status='paused' WHERE id='payments'").run();
  await assert.rejects(classifyRecordedReceipt(db, value, recipient, rpc.fetcher), /active unit/);
  assert.equal(rpc.methods.length, 0);
});

test("amount mismatch, self-payment and evidence changed during RPC cannot become external revenue", async () => {
  resetDatabaseForTests(); const db = getDatabase(), value = input();
  const mismatch = rpcFixture((m, _p, r) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], data: `0x${(30000n).toString(16).padStart(64,"0")}`}]} : r);
  await assert.rejects(classifyRecordedReceipt(db, value, recipient, mismatch.fetcher), /amount/);
  const self = rpcFixture((m, _p, r) => m === "eth_getTransactionReceipt" ? {...r, logs: [{...r.logs[0], topics: [TRANSFER_TOPIC, topic(recipient), topic(recipient)]}]} : r);
  await assert.rejects(classifyRecordedReceipt(db, value, recipient, self.fetcher), /self-transfer/);
  const changed = rpcFixture((m, p, r) => { if (m === "eth_getBlockByNumber" && p[0] === "finalized") db.prepare("UPDATE earns SET note='changed' WHERE id=?").run(value.earnId); return r; });
  await assert.rejects(classifyRecordedReceipt(db, value, recipient, changed.fetcher), /earning changed/);
  assert.equal(receiptClassificationSummary(db).eligibleExternalUsdc, "0.000000");
  assert.equal(isKnownOwnerTestPayerHash("3711e2388cfbd486c76144b5c2481f502b8f0da827fc63df9989a30a0f9fd69f"), true);
});

test("review queue is bounded, complete-counted, read-only and omits private fields", () => {
  resetDatabaseForTests(); const db = getDatabase();
  for (let i = 0; i < 25; i++) input(`private-id-${i}`);
  const before = db.prepare("SELECT total_changes() AS n").get();
  const queue = receiptReviewQueue(db);
  assert.equal(queue.total, 25); assert.equal(queue.items.length, 20);
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), before);
  assert.doesNotMatch(JSON.stringify(queue), /private-id|private fixture|external_ref|earnId/);
  assert.ok(queue.items.every(row => row.reason === "missing_classification"));
});

test("CLI confirmation grammar rejects ambiguous inputs before opening a database", () => {
  const valid = ["classify", "earning", "external_customer", "--fingerprint", "a".repeat(64), "--tx", tx, "--write-mode", "--confirm", "--confirm-attribution", "--independent-payer"];
  assert.equal(parseReceiptCommand(valid).command, "classify");
  const dir = mkdtempSync(path.join(tmpdir(), "bh-receipt-review-")), db = path.join(dir, "absent.sqlite");
  try {
    for (const args of [valid.filter(v => v !== "--confirm"), valid.filter(v => v !== "--independent-payer"), [...valid, "--confirm"], [...valid, "--recipient", recipient], ["list", "--confirm"]]) {
      const result = spawnSync(process.execPath, ["--import", "tsx", "src/cli-receipts.ts", ...args], {env: {...process.env, NODE_ENV: "test", HOLDCO_DB_PATH: db}, encoding: "utf8"});
      assert.equal(result.status, 1); assert.equal(existsSync(db), false);
    }
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test.after(() => closeDatabaseForTests());
