import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getDatabase, resetDatabaseForTests, closeDatabaseForTests } from "../src/kernel/database.js";
import { earningFingerprint, earningIdentities, recordReceiptClassification, receiptClassificationSummary, type ReceiptClass } from "../src/kernel/receipt-classifications.js";
import { applyReviewedReceiptBundle, reviewedReceiptSummary } from "../src/kernel/reviewed-receipts.js";
import { portfolioOverview } from "../src/kernel/portfolio.js";
import { treasuryQuote } from "../src/treasury.js";

function earn(id: string, micros = 500_000_000n, currency = "USDC") {
  const db = getDatabase();
  db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES (?,?,'seller',?,'fixture','payments',?)").run(id, `2026-09-19:${id}`, micros, currency);
  return earningIdentities(db).find(row => row.id === id)!;
}
function annotate(id: string, category: ReceiptClass, tx = "a", independent = category === "external_customer") {
  const db = getDatabase(), earning = earningIdentities(db).find(row => row.id === id)!;
  return recordReceiptClassification(db, {earnId: id, fingerprint: earningFingerprint(earning), category, settlementRef: `eip155:8453:0x${tx.repeat(64)}:1`, independentPayerConfirmed: independent, source: "owner:test"});
}

test("owner tests, internal transfers, unknown receipts and USD cannot unlock the USDC funding gate", () => {
  resetDatabaseForTests(); const db = getDatabase();
  earn("owner"); annotate("owner", "owner_test", "a");
  earn("internal"); annotate("internal", "internal_transfer", "b");
  earn("unknown");
  earn("usd", 999_000_000n, "USD"); annotate("usd", "external_customer", "c");
  const before = db.prepare("SELECT total_changes() AS n").get();
  const summary = receiptClassificationSummary(db);
  assert.equal(summary.eligibleExternalUsdc, "0.000000"); assert.equal(summary.canFund, false);
  assert.equal(summary.groups.length, 4);
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), before);
  earn("customer", 499_999_999n); annotate("customer", "external_customer", "d");
  assert.equal(receiptClassificationSummary(db).canFund, false);
  earn("micro", 1n); annotate("micro", "external_customer", "e");
  assert.equal(receiptClassificationSummary(db).eligibleExternalUsdc, "500.000000");
  assert.equal(receiptClassificationSummary(db).canFund, true);
});

test("classifications require exact content and owner confirmation; conflicts and reused receipts are rejected", () => {
  resetDatabaseForTests(); const db = getDatabase(); earn("one"); earn("two");
  assert.throws(() => annotate("one", "external_customer", "a", false), /confirmation/);
  const first = annotate("one", "owner_test");
  assert.deepEqual(annotate("one", "owner_test"), first);
  assert.throws(() => annotate("one", "external_customer"), /append-only/);
  assert.throws(() => annotate("two", "external_customer"), /already assigned/);
  annotate("two", "external_customer", "b");
  db.prepare("UPDATE earns SET amount_micros=600000000 WHERE id='two'").run();
  assert.equal(receiptClassificationSummary(db).eligibleExternalUsdc, "0.000000");
  assert.equal(receiptClassificationSummary(db).groups.find(group => group.category === "unclassified")?.count, 1);
});

function seedReviewedFixtures() {
  const db = getDatabase();
  const fixture = JSON.parse(readFileSync("data/ledger.json", "utf8"));
  fixture.earns.forEach((row: any, index: number) => db.prepare("INSERT INTO earns(id,ts,source,amount_micros,note,unit,currency) VALUES (?,?,?,?,?,?,'USDC')").run(`bundle-${index}`, row.ts, row.source, Math.round(row.amount * 1_000_000), row.note, row.unit));
}

test("approved handoff applies exact owner-test exclusions idempotently without changing financial records or creating runs", () => {
  resetDatabaseForTests(); const db = getDatabase(); seedReviewedFixtures();
  const before = db.prepare("SELECT * FROM earns ORDER BY id").all();
  const result = applyReviewedReceiptBundle(db);
  assert.equal(result.appliedCount, 4);
  assert.equal(receiptClassificationSummary(db).groups.find(group => group.category === "owner_test")?.amount, "0.090000");
  const changes = db.prepare("SELECT total_changes() AS n").get();
  assert.deepEqual(applyReviewedReceiptBundle(db), result);
  assert.deepEqual(db.prepare("SELECT total_changes() AS n").get(), changes);
  assert.deepEqual(db.prepare("SELECT * FROM earns ORDER BY id").all(), before);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM journal_transactions").get() as any).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM import_records WHERE collection='autonomy-runs'").get() as any).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM unit_review_outcomes").get() as any).n, 0);
  assert.equal(portfolioOverview(db).scorecards.find(row => row.unitId === "payments")?.signal, "validate");
  assert.equal(portfolioOverview(db).decisionBriefs.find(row => row.unitId === "payments")?.prompt, "investigate");
});

test("destination mismatches and ambiguous records do not acquire a classification", () => {
  resetDatabaseForTests(); const db = getDatabase(); seedReviewedFixtures();
  db.prepare("UPDATE earns SET amount_micros=999 WHERE id='bundle-0'").run();
  db.prepare("INSERT INTO earns SELECT 'duplicate',ts,source,amount_micros,note,unit,'different-ref',currency FROM earns WHERE id='bundle-1'").run();
  const result = applyReviewedReceiptBundle(db);
  assert.equal(result.appliedCount, 2);
  assert.equal(result.records[0].state, "no_matching_record");
  assert.equal(result.records[1].state, "ambiguous_record");
  assert.equal(receiptClassificationSummary(db).canFund, false);
  assert.match(result.solana, /stopped/);
  assert.doesNotMatch(JSON.stringify(result), /78DD2|A218717|F51dA7|private\/|\.sqlite/);
});

test("treasury quote uses classified external receipts rather than gross accounting earnings", async () => {
  resetDatabaseForTests(); earn("test", 900_000_000n); annotate("test", "owner_test");
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = (async () => ({json: async () => ({result: "0x" + "0".repeat(128) + (4n * 10n ** 25n).toString(16).padStart(64, "0")})})) as any;
  try {
    const quote = await treasuryQuote(5);
    assert.equal(quote.gate.externalRevenue, 0); assert.equal(quote.gate.canFund, false);
    assert.match(quote.gate.note, /Owner tests/);
  } finally { globalThis.fetch = fetchBefore; }
});

test.after(() => closeDatabaseForTests());
