import type Database from "better-sqlite3";
import { earningFingerprint, earningIdentities, recordReceiptClassification } from "./receipt-classifications.js";

// Owner-approved, versioned exclusion receipt. No wallets, secrets, arbitrary artifacts,
// positive revenue approvals, accounting entries or executable runs are imported.
export const REVIEWED_RECEIPT_ID = "owner-tests-2026-09-19-v1";
// Owner-confirmed testing payer, represented without publishing its raw address.
export function isKnownOwnerTestPayerHash(digest: string): boolean {
  return digest === "3711e2388cfbd486c76144b5c2481f502b8f0da827fc63df9989a30a0f9fd69f";
}
export const REVIEWED_TEST_RECEIPTS = [
  {fingerprint: "59faf0134a6741b1541540591d3a284e1ca198ef418c1784b61bb9e5cb38d696", tx: "0xbd71e2a731f22461d387550532c1557a426fdec8b23d0aea12a074aba2088206", logIndex: 53},
  {fingerprint: "956d7c79e4b7c489099406090f449fb1e74e48f5c2485141835d26835b2c29ac", tx: "0x65014f342b459dcae01820f9a43b40f22b34fc3fe2674028115a72544567cc7c", logIndex: 434},
  {fingerprint: "8b02f911a0d7e1af452436ec994776d6738565ade3c6e9e77c652f075cfa00b5", tx: "0xa5f3f230c220af8f05496cc5055fb306b5adbb288bd12e94a8bcebb77f5a4d81", logIndex: 394},
  {fingerprint: "e10a7d8d1c67da1688350c37c6dc04183f702dbfb9cdeb20349d36c8d24833bd", tx: "0x8de51a1e958beac6f8dbd1db4fb47021bbea6342a0cc5da55054cfb347f1e9a9", logIndex: 339},
] as const;

/** Explicit deployment/startup handoff. Missing or ambiguous matches are never guessed. */
export function applyReviewedReceiptBundle(db: Database.Database) {
  return db.transaction(() => {
    const earnings = earningIdentities(db);
    for (const receipt of REVIEWED_TEST_RECEIPTS) {
      const matches = earnings.filter(row => earningFingerprint(row) === receipt.fingerprint);
      if (matches.length !== 1) continue;
      recordReceiptClassification(db, {
        earnId: matches[0].id, fingerprint: receipt.fingerprint, category: "owner_test",
        settlementRef: `eip155:8453:${receipt.tx}:${receipt.logIndex}`,
        independentPayerConfirmed: false, source: REVIEWED_RECEIPT_ID,
      });
    }
    const at = new Date().toISOString();
    db.prepare("INSERT OR IGNORE INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES (?,?,?,?,?,?)").run("reviewed-receipt-bundles-v1", REVIEWED_RECEIPT_ID, "release:owner-approved", Date.now(), JSON.stringify({id: REVIEWED_RECEIPT_ID, approvedAt: "2026-09-19", purpose: "Owner-test exclusions only"}), at);
    return reviewedReceiptSummary(db);
  }).immediate();
}

export function reviewedReceiptSummary(db: Database.Database) {
  const earnings = earningIdentities(db);
  const imported = Boolean(db.prepare("SELECT 1 FROM import_records WHERE collection=? AND source_id=?").get("reviewed-receipt-bundles-v1", REVIEWED_RECEIPT_ID));
  const records = REVIEWED_TEST_RECEIPTS.map(receipt => {
    const matches = earnings.filter(row => earningFingerprint(row) === receipt.fingerprint);
    const row = matches.length === 1 ? db.prepare("SELECT payload_json FROM import_records WHERE collection=? AND source_id=?").get("receipt-classifications-v1", matches[0].id) as {payload_json: string} | undefined : undefined;
    const annotation = row ? JSON.parse(row.payload_json) : null;
    const applied = imported && annotation?.fingerprint === receipt.fingerprint && annotation?.category === "owner_test" && annotation?.source === REVIEWED_RECEIPT_ID;
    return {transaction: receipt.tx, state: applied ? "applied" : matches.length === 0 ? "no_matching_record" : matches.length > 1 ? "ambiguous_record" : "not_applied"};
  });
  return {
    id: REVIEWED_RECEIPT_ID, approvedAt: "2026-09-19", imported,
    appliedCount: records.filter(row => row.state === "applied").length, expectedCount: records.length, records,
    finding: "Four successful Base USDC transfers corroborate 0.09 USDC of recorded owner-funded tests. API attribution is inferred from amount and time; independent customer revenue is not established.",
    localRun: {completedAt: "2026-09-19T02:16:46.315Z", inputSha256: "1a10f3587017e28cda84ebfa42ffe4fdcd311e754ba1cf169ddc8101bac44106", outcome: "Not attested at export; this is a local evidence snapshot, not a production run or live outcome feed."},
    solana: "Owner reports the Solana x402 attempt was unsuccessful and stopped. Solana history was not independently checked; public Solana payments remain disabled.",
  };
}
