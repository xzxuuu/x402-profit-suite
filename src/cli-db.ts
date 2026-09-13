import { databaseReadiness, getDatabase } from "./kernel/database.js";
import { journalIsBalanced, ledgerTotalsMicros } from "./kernel/accounting.js";

const db = getDatabase();
const migrations = db.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all();
const units = db.prepare("SELECT id, status, policy_version AS policyVersion FROM units ORDER BY id").all();
const proposalCounts = db.prepare("SELECT status, COUNT(*) AS count FROM proposals GROUP BY status ORDER BY status").all();
const readiness = databaseReadiness(db);
console.log(JSON.stringify({
  schema: migrations,
  readiness,
  journalBalanced: journalIsBalanced(db),
  ledgerMicros: ledgerTotalsMicros(db),
  units,
  proposals: proposalCounts,
}, null, 2));
if (!journalIsBalanced(db)) process.exit(1);
if (!readiness.ready) process.exit(1);
