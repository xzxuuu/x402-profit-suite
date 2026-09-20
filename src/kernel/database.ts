import Database from "better-sqlite3";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { importLegacyLedger, type LegacyLedger } from "./legacy.js";
import { UNIT_MANIFESTS } from "./units.js";
import type { UnitId } from "./types.js";

const SCHEMA_VERSION = 9;
const DEFAULT_DB = path.resolve(process.cwd(), "data", "holdco.sqlite");
const TEST_DB = ":memory:";
let singleton: Database.Database | undefined;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mandate TEXT NOT NULL,
  status TEXT NOT NULL,
  default_risk TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  budget_micros INTEGER NOT NULL,
  kill_criteria TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at TEXT NOT NULL,
  starting_capital_micros INTEGER NOT NULL,
  trading_pnl_micros INTEGER NOT NULL DEFAULT 0,
  halted INTEGER NOT NULL DEFAULT 0,
  halt_reason TEXT
);

CREATE TABLE IF NOT EXISTS spends (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  bucket TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros >= 0),
  note TEXT NOT NULL,
  unit TEXT NOT NULL,
  source_id TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS earns (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  source TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros >= 0),
  note TEXT NOT NULL,
  unit TEXT NOT NULL,
  external_ref TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  size_micros INTEGER NOT NULL,
  pnl_micros INTEGER NOT NULL,
  note TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_transactions (
  id TEXT PRIMARY KEY,
  unit TEXT NOT NULL,
  source TEXT NOT NULL,
  external_ref TEXT UNIQUE,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id TEXT NOT NULL REFERENCES journal_transactions(id) ON DELETE CASCADE,
  account TEXT NOT NULL,
  unit TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros >= 0),
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit'))
);

CREATE INDEX IF NOT EXISTS journal_lines_tx_idx ON journal_lines(transaction_id);

CREATE TABLE IF NOT EXISTS meter_events (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  route TEXT NOT NULL,
  network TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros >= 0),
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  ref TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS meter_route_idx ON meter_events(route, ok);

CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  action_type TEXT NOT NULL,
  risk_class TEXT NOT NULL,
  target_json TEXT NOT NULL,
  expected_result TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  model_json TEXT,
  payload_json TEXT NOT NULL,
  proposal_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS proposal_status_idx ON proposals(status, expires_at);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(id),
  proposal_hash TEXT NOT NULL,
  approver TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS approval_proposal_idx ON approvals(proposal_id, created_at);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  outcome TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_lots (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  asset TEXT NOT NULL,
  chain TEXT NOT NULL,
  quantity_atomic TEXT NOT NULL,
  decimals INTEGER NOT NULL,
  mark_usd_micros INTEGER,
  as_of TEXT NOT NULL,
  source TEXT NOT NULL,
  classification TEXT NOT NULL CHECK (classification IN ('paper', 'actual'))
);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  retention TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_snapshots (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  freshness TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_runs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  task TEXT NOT NULL,
  input_sha256 TEXT NOT NULL,
  output_sha256 TEXT,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  metadata_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_catalog (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL,
  schema_json TEXT NOT NULL,
  source_refs_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (unit_id, name, version)
);

CREATE TABLE IF NOT EXISTS paper_positions (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  asset TEXT NOT NULL,
  chain TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('long', 'short')),
  quantity_atomic TEXT NOT NULL,
  decimals INTEGER NOT NULL,
  entry_usd_micros INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  pnl_micros INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS import_runs (
  id TEXT PRIMARY KEY,
  source_root TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL,
  counts_json TEXT NOT NULL,
  error TEXT
);

CREATE TABLE IF NOT EXISTS import_records (
  collection TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_file TEXT NOT NULL,
  source_index INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (collection, source_id)
);

CREATE TABLE IF NOT EXISTS job_locks (
  name TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS freelance_jobs (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  scope TEXT NOT NULL,
  acceptance_json TEXT NOT NULL,
  amount_micros INTEGER NOT NULL,
  currency TEXT NOT NULL,
  due_at TEXT,
  artifact_refs_json TEXT NOT NULL,
  payment_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_targets (
  id TEXT PRIMARY KEY,
  program TEXT NOT NULL,
  owner TEXT NOT NULL,
  in_scope_json TEXT NOT NULL,
  out_scope_json TEXT NOT NULL,
  allowed_methods_json TEXT NOT NULL,
  rate_limit_per_minute INTEGER NOT NULL,
  disclosure_channel TEXT NOT NULL,
  authorization_evidence TEXT NOT NULL,
  authorization_expires_at TEXT NOT NULL,
  status TEXT NOT NULL
);
`;

// Migrations are append-only. Once a version has shipped, its SQL is never
// edited; future schema changes must add another numbered entry. Version 1 is
// the initial control-plane schema and is deliberately idempotent so a fresh
// volume and an already-created database take the same path.
const MIGRATIONS: readonly { version: number; sql: string }[] = [
  { version: 1, sql: SCHEMA },
  {
    version: 2,
    sql: `
      ALTER TABLE approvals ADD COLUMN idempotency_key TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS approvals_idempotency_idx ON approvals(idempotency_key);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE freelance_jobs ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE freelance_jobs ADD COLUMN reconciliation_status TEXT NOT NULL DEFAULT 'unreconciled';
    `,
  },
  {
    version: 4,
    sql: `
      ALTER TABLE earns ADD COLUMN currency TEXT NOT NULL DEFAULT 'USDC' CHECK (currency IN ('USD', 'USDC'));
    `,
  },
  {
    version: 5,
    sql: `
      CREATE TABLE unit_reviews (
        id TEXT PRIMARY KEY,
        unit_id TEXT NOT NULL REFERENCES units(id),
        period TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('continue', 'increase_attention', 'harvest', 'pause_candidate', 'close_candidate')),
        thesis TEXT NOT NULL,
        milestone TEXT NOT NULL,
        rationale TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        next_review_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (unit_id, period)
      );
      CREATE INDEX unit_reviews_next_idx ON unit_reviews(next_review_at, unit_id);
    `,
  },
  {
    version: 6,
    sql: `
      CREATE TABLE unit_review_outcomes (
        id TEXT PRIMARY KEY,
        review_id TEXT NOT NULL UNIQUE REFERENCES unit_reviews(id),
        outcome TEXT NOT NULL CHECK (outcome IN ('achieved', 'missed', 'superseded')),
        note TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX unit_review_outcomes_created_idx ON unit_review_outcomes(created_at, review_id);
    `,
  },
  {
    version: 7,
    sql: `
      CREATE TABLE unit_effort (
        id TEXT PRIMARY KEY,
        unit_id TEXT NOT NULL REFERENCES units(id),
        work_date TEXT NOT NULL,
        minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
        category TEXT NOT NULL CHECK (category IN ('build', 'operations', 'research', 'sales', 'governance', 'maintenance')),
        idempotency_key TEXT NOT NULL UNIQUE,
        reverses_entry_id TEXT UNIQUE REFERENCES unit_effort(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX unit_effort_date_unit_idx ON unit_effort(work_date, unit_id);
    `,
  },
  {
    version: 8,
    sql: `
      INSERT OR IGNORE INTO events (id, unit_id, actor, action, idempotency_key, outcome, payload_json, evidence_json, created_at)
      SELECT 'event-portfolio-focus-v1-' || id, id, 'system', 'unit_archived_by_portfolio_focus', 'portfolio-focus-v1:' || id, 'completed',
        '{"unitId":"' || id || '","from":"' || status || '","to":"archived","reason":"Portfolio focus narrowed to crypto intelligence and authorized security; operational history is preserved."}',
        '[]', strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM units WHERE id IN ('freelance','growth','labs','treasury') AND status IN ('active','incubating');
      UPDATE units SET status='archived', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id IN ('freelance','growth','labs','treasury') AND status IN ('active','incubating');
    `,
  },
  {
    version: 9,
    sql: `
      CREATE TABLE research_agent_runs (
        id TEXT PRIMARY KEY,
        run_key TEXT NOT NULL UNIQUE,
        policy_version TEXT NOT NULL,
        input_sha256 TEXT CHECK (input_sha256 IS NULL OR (length(input_sha256) = 64 AND input_sha256 NOT GLOB '*[^a-f0-9]*')),
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'skipped', 'failed')),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX research_agent_runs_recent_idx ON research_agent_runs(started_at DESC, id DESC);
    `,
  },
];

function dbPath(): string {
  return process.env.HOLDCO_DB_PATH || (process.env.NODE_ENV === "test" ? TEST_DB : DEFAULT_DB);
}

function now(): string {
  return new Date().toISOString();
}

function seedUnits(db: Database.Database): void {
  const insert = db.prepare(`
    INSERT INTO units (id, name, mandate, status, default_risk, capabilities_json, budget_micros, kill_criteria, policy_version, created_at, updated_at)
    VALUES (@id, @name, @mandate, @status, @defaultRisk, @capabilities, @budgetMicros, @killCriteria, @policyVersion, @now, @now)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, mandate=excluded.mandate, default_risk=excluded.default_risk,
      capabilities_json=excluded.capabilities_json, budget_micros=excluded.budget_micros,
      kill_criteria=excluded.kill_criteria, policy_version=excluded.policy_version, updated_at=excluded.updated_at
  `);
  for (const manifest of Object.values(UNIT_MANIFESTS)) {
    insert.run({
      id: manifest.id,
      name: manifest.name,
      mandate: manifest.mandate,
      status: manifest.status,
      defaultRisk: manifest.defaultRisk,
      capabilities: JSON.stringify(manifest.capabilities),
      budgetMicros: manifest.budgetMicros,
      killCriteria: manifest.killCriteria,
      policyVersion: manifest.policyVersion,
      now: now(),
    });
  }
}


function applySchema(db: Database.Database): void {
  // The migration table itself is part of the immutable initial migration,
  // but it must exist before we can inspect which numbered entries ran. The
  // whole migration sequence is one immediate transaction so a failed ALTER
  // cannot leave a partially upgraded database claiming a usable version.
  const apply = db.transaction(() => {
    db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const migration of MIGRATIONS) {
      const existing = db.prepare("SELECT version FROM schema_migrations WHERE version=?").get(migration.version);
      if (existing) continue;
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(migration.version, now());
    }
    const latest = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version?: number | null };
    if ((latest.version ?? 0) !== SCHEMA_VERSION) throw new Error("database schema migration state is incomplete");
    seedUnits(db);
  });
  apply.immediate();
}

function insertOpeningLedgerIfNeeded(db: Database.Database): void {
  if (process.env.NODE_ENV === "test") return;
  const row = db.prepare("SELECT id FROM ledger_meta WHERE id=1").get();
  if (row) return;
  const candidatePaths = [
    process.env.HOLDCO_SEED_DIR ? path.resolve(process.env.HOLDCO_SEED_DIR, "ledger.json") : "",
    path.resolve(process.cwd(), "data-seed", "ledger.json"),
    path.resolve(process.cwd(), "data", "ledger.json"),
  ].filter(Boolean);
  let source: any = undefined;
  for (const candidate of candidatePaths) {
    if (!existsSync(candidate)) continue;
    try {
      source = JSON.parse(readFileSync(candidate, "utf8"));
      break;
    } catch {
      throw new Error("ledger seed is not valid JSON; refusing database bootstrap");
    }
  }
  if (!source) source = {
    startedAt: now(),
    startingCapital: 100,
    opsSpent: 0,
    x402Spent: 0,
    tradingPnl: 0,
    sellerEarned: 0,
    bountyEarned: 0,
    freelanceEarned: 0,
    spends: [],
    earns: [],
    trades: [],
    halted: false,
  } satisfies LegacyLedger;
  const tx = db.transaction(() => {
    importLegacyLedger(db, source as LegacyLedger, "bootstrap");
    db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES ('bootstrap_source', ?)").run(candidatePaths.find((p) => existsSync(p)) ?? "fresh");
  });
  tx.immediate();
}

export function openDatabase(file: string, bootstrap = false): Database.Database {
  if (file !== TEST_DB) mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  if (file !== TEST_DB) db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  applySchema(db);
  if (bootstrap) insertOpeningLedgerIfNeeded(db);
  return db;
}

/** Open an existing database for read-only inspection without schema or seed writes. */
export function openDatabaseReadOnly(file = dbPath()): Database.Database {
  if (file === TEST_DB) throw new Error("read-only database inspection requires a persisted database file");
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    db.pragma("query_only = ON");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function getDatabase(): Database.Database {
  if (singleton) return singleton;
  singleton = openDatabase(dbPath(), true);
  return singleton;
}

export function databaseReadiness(db: Database.Database = getDatabase()): { ready: boolean; migrationHash: string | null } {
  const row = db.prepare("SELECT value FROM settings WHERE key='migration_complete'").get() as { value?: string } | undefined;
  const hash = row?.value ?? null;
  const completed = hash
    ? db.prepare("SELECT id FROM import_runs WHERE source_hash=? AND status='completed' ORDER BY completed_at DESC LIMIT 1").get(hash) as { id?: string } | undefined
    : undefined;
  return { ready: /^[a-f0-9]{64}$/.test(hash ?? "") && Boolean(completed?.id), migrationHash: hash };
}

/** Production startup calls this after migration; development stays usable on a fresh local volume. */
export function assertRuntimeDatabaseReady(): void {
  if (process.env.X402_ENV !== "production" && process.env.HOLDCO_REQUIRE_MIGRATION !== "1") return;
  const readiness = databaseReadiness();
  if (!readiness.ready) throw new Error("database migration is incomplete; run npm run db:migrate before starting production");
}

export function withWriteTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDatabase();
  const tx = db.transaction(() => fn(db));
  return tx.immediate();
}

export function closeDatabaseForTests(): void {
  singleton?.close();
  singleton = undefined;
}

export function resetDatabaseForTests(): void {
  const db = getDatabase();
  db.exec(`
    DELETE FROM approvals;
    DELETE FROM events;
    DELETE FROM journal_lines;
    DELETE FROM journal_transactions;
    DELETE FROM spends;
    DELETE FROM earns;
    DELETE FROM trades;
    DELETE FROM ledger_meta;
    DELETE FROM meter_events;
    DELETE FROM proposals;
    DELETE FROM asset_lots;
    DELETE FROM artifacts;
    DELETE FROM source_snapshots;
    DELETE FROM model_runs;
    DELETE FROM product_catalog;
    DELETE FROM research_agent_runs;
    DELETE FROM paper_positions;
    DELETE FROM import_runs;
    DELETE FROM import_records;
    DELETE FROM job_locks;
    DELETE FROM freelance_jobs;
    DELETE FROM security_targets;
    DELETE FROM unit_review_outcomes;
    DELETE FROM unit_reviews;
    DELETE FROM unit_effort;
    DELETE FROM settings;
  `);
  applySchema(db);
  const createdAt = now();
  const reset = db.transaction(() => {
    db.prepare("INSERT INTO ledger_meta(id, started_at, starting_capital_micros, trading_pnl_micros, halted) VALUES (1, ?, ?, 0, 0)").run(createdAt, 100_000_000);
    db.prepare("INSERT INTO journal_transactions(id, unit, source, external_ref, note, created_at) VALUES ('opening-capital', 'kernel', 'bootstrap', 'tests:opening', 'opening capital', ?)").run(createdAt);
    db.prepare("INSERT INTO journal_lines(transaction_id, account, unit, currency, amount_micros, direction) VALUES ('opening-capital', 'cash', 'kernel', 'USDC', 100000000, 'debit')").run();
    db.prepare("INSERT INTO journal_lines(transaction_id, account, unit, currency, amount_micros, direction) VALUES ('opening-capital', 'opening_equity', 'kernel', 'USDC', 100000000, 'credit')").run();
  });
  reset.immediate();
}

export type SqlDatabase = Database.Database;
export type { UnitId };
