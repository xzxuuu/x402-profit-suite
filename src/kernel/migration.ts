import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { openDatabase } from "./database.js";
import { importLegacyLedger, amountToMicros, sourceHash } from "./legacy.js";
import { journalIsBalanced, loadLedgerFromDatabase } from "./accounting.js";
import { safeErrorMessage } from "./log-safe.js";
import type { LegacyLedger } from "./legacy.js";
import type { SqlDatabase } from "./database.js";

const MAX_FILE_BYTES = 16 * 1024 * 1024;
const SOURCE_FILES = [
  "ledger.json",
  "meter.jsonl",
  "access.jsonl",
  "queue.json",
  "experiments.json",
  "contests.json",
  "labs.json",
  "recon.json",
  "scans.jsonl",
];

function readBounded(file: string): string {
  const size = statSync(file).size;
  if (size > MAX_FILE_BYTES) throw new Error(`migration source too large: ${path.basename(file)}`);
  return readFileSync(file, "utf8");
}

function filesFor(root: string): { file: string; relative: string; contents: string }[] {
  const files: { file: string; relative: string; contents: string }[] = [];
  for (const name of SOURCE_FILES) {
    const file = path.resolve(root, name);
    if (existsSync(file) && statSync(file).isFile()) files.push({ file, relative: name, contents: readBounded(file) });
  }
  return files;
}

function combinedSourceHash(files: { relative: string; contents: string }[]): string {
  const hash = createHash("sha256");
  for (const file of files.sort((a, b) => a.relative.localeCompare(b.relative))) hash.update(file.relative).update("\0").update(file.contents).update("\0");
  return hash.digest("hex");
}

function parseJson(contents: string, file: string): unknown {
  try {
    return JSON.parse(contents);
  } catch {
    throw new Error(`migration source is not valid JSON: ${file}`);
  }
}

function jsonObject(value: unknown, file: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`migration source must be an object: ${file}`);
  return value as Record<string, unknown>;
}

function jsonArray(value: unknown, file: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`migration source must be an array: ${file}`);
  return value;
}

function existingLedgerMatches(db: SqlDatabase, legacy: LegacyLedger): void {
  const current = loadLedgerFromDatabase(db);
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6;
  if (!close(current.startingCapital, legacy.startingCapital)) throw new Error("existing database does not match ledger seed field startingCapital");
  if (current.halted !== Boolean(legacy.halted) || (current.haltReason ?? "") !== (legacy.haltReason ?? "")) throw new Error("existing database does not match ledger seed halt state");
  const expected = {
    opsSpent: legacy.opsSpent,
    x402Spent: legacy.x402Spent,
    tradingPnl: legacy.tradingPnl,
    sellerEarned: legacy.sellerEarned,
    bountyEarned: legacy.bountyEarned,
    freelanceEarned: legacy.freelanceEarned,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (!close(current[key as keyof typeof expected] as number, value)) throw new Error(`existing database does not match ledger seed field ${key}`);
  }
  // The previous JSON writer accepted unknown units by routing them to
  // holdco. Match that compatibility behavior while comparing derived books.
  const normalized: Record<string, { spent: number; earned: number }> = {};
  const normalizeUnit = (value: string | undefined): string => {
    if (value === "bounties") return "security";
    return value && ["kernel", "payments", "data", "freelance", "growth", "security", "markets", "treasury", "labs"].includes(value) ? value : "holdco";
  };
  for (const entry of legacy.spends ?? []) {
    const unit = normalizeUnit(entry.unit);
    const book = normalized[unit] ??= { spent: 0, earned: 0 };
    book.spent += entry.amount;
  }
  for (const entry of legacy.earns ?? []) {
    const unit = normalizeUnit(entry.unit);
    const book = normalized[unit] ??= { spent: 0, earned: 0 };
    book.earned += entry.amount;
  }
  const currentUnits = current.units ?? {};
  const allUnits = new Set([...Object.keys(normalized), ...Object.keys(currentUnits)]);
  for (const unit of allUnits) {
    const want = normalized[unit] ?? { spent: 0, earned: 0 };
    const got = currentUnits[unit] ?? { spent: 0, earned: 0 };
    if (!close(got.spent, want.spent) || !close(got.earned, want.earned)) throw new Error(`existing database unit totals do not reconcile for ${unit}`);
  }
  const normalizeSpend = (entry: { ts: string; bucket: string; amount: number; note: string; unit?: string }) => JSON.stringify([entry.ts, entry.bucket, amountToMicros(entry.amount, "legacy spend"), entry.note, normalizeUnit(entry.unit)]);
  const normalizeEarn = (entry: { ts: string; source: string; amount: number; note: string; unit?: string }) => JSON.stringify([entry.ts, entry.source, amountToMicros(entry.amount, "legacy earn"), entry.note, normalizeUnit(entry.unit)]);
  const currentSpends = (db.prepare("SELECT ts, bucket, amount_micros, note, unit FROM spends").all() as { ts: string; bucket: string; amount_micros: number; note: string; unit: string }[])
    .map((entry) => JSON.stringify([entry.ts, entry.bucket, entry.amount_micros, entry.note, entry.unit])).sort();
  const legacySpends = (legacy.spends ?? []).map(normalizeSpend).sort();
  if (currentSpends.length !== legacySpends.length || currentSpends.some((value, index) => value !== legacySpends[index])) throw new Error("existing database spends do not reconcile with the ledger seed");
  const currentEarns = (db.prepare("SELECT ts, source, amount_micros, note, unit FROM earns").all() as { ts: string; source: string; amount_micros: number; note: string; unit: string }[])
    .map((entry) => JSON.stringify([entry.ts, entry.source, entry.amount_micros, entry.note, entry.unit])).sort();
  const legacyEarns = (legacy.earns ?? []).map(normalizeEarn).sort();
  if (currentEarns.length !== legacyEarns.length || currentEarns.some((value, index) => value !== legacyEarns[index])) throw new Error("existing database earns do not reconcile with the ledger seed");
  const normalizeTrade = (trade: { ts: string; symbol: string; side: string; sizeUsdc: number; pnl: number; note: string }) => JSON.stringify([trade.ts, trade.symbol, trade.side, trade.sizeUsdc, trade.pnl, trade.note]);
  const currentTrades = current.trades.map(normalizeTrade).sort();
  const legacyTrades = (legacy.trades ?? []).map((trade) => normalizeTrade(trade)).sort();
  if (currentTrades.length !== legacyTrades.length || currentTrades.some((value, index) => value !== legacyTrades[index])) throw new Error("existing database trades do not reconcile with the ledger seed");
  if (!journalIsBalanced(db)) throw new Error("existing database journal is not balanced");
}

function recordImport(db: SqlDatabase, collection: string, sourceId: string, sourceFile: string, sourceIndex: number, payload: unknown): boolean {
  const payloadJson = JSON.stringify(payload);
  const existing = db.prepare("SELECT source_file, source_index, payload_json FROM import_records WHERE collection=? AND source_id=?").get(collection, sourceId) as { source_file: string; source_index: number; payload_json: string } | undefined;
  if (existing) {
    if (existing.source_file !== sourceFile || existing.source_index !== sourceIndex || existing.payload_json !== payloadJson) throw new Error(`migration source row conflicts with imported ${collection}/${sourceId}`);
    return false;
  }
  db.prepare("INSERT INTO import_records(collection, source_id, source_file, source_index, payload_json, imported_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    collection, sourceId, sourceFile, sourceIndex, payloadJson, new Date().toISOString(),
  );
  return true;
}

function validateCollectionRow(collection: string, row: unknown, index: number): void {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`migration ${collection}[${index}] must be an object`);
  const value = row as Record<string, unknown>;
  if (typeof value.id !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(value.id)) throw new Error(`migration ${collection}[${index}] has an invalid id`);
  if (collection === "queue") {
    if (!(["x", "farcaster", "blog"] as unknown[]).includes(value.channel) || typeof value.text !== "string" || value.text.length > 5_000 || !["pending", "approved", "posted"].includes(String(value.status))) throw new Error(`migration queue[${index}] schema is invalid`);
  } else if (collection === "experiments") {
    if (typeof value.thesis !== "string" || typeof value.invalidation !== "string" || !Number.isFinite(value.maxLossUsdc as number) || !["open", "won", "lost", "invalidated"].includes(String(value.status))) throw new Error(`migration experiments[${index}] schema is invalid`);
  } else if (collection === "contests") {
    if (typeof value.platform !== "string" || typeof value.name !== "string" || !Number.isFinite(value.prizeUsdc as number) || !["active", "won", "scoreless", "skipped"].includes(String(value.status))) throw new Error(`migration contests[${index}] schema is invalid`);
  } else if (collection === "labs") {
    if (typeof value.name !== "string" || typeof value.hypothesis !== "string" || !Array.isArray(value.routes) || !["incubating", "graduated", "killed"].includes(String(value.status))) throw new Error(`migration labs[${index}] schema is invalid`);
  }
}

function importArray(db: SqlDatabase, collection: string, file: string, value: unknown): number {
  const rows = jsonArray(value, file);
  const sourceIds = new Set<string>();
  for (const [index, row] of rows.entries()) {
    validateCollectionRow(collection, row, index);
    const sourceId = row && typeof row === "object" && "id" in row && typeof (row as any).id === "string" ? String((row as any).id) : `${file}:${index}`;
    if (sourceIds.has(sourceId)) throw new Error(`migration ${collection}[${index}] duplicates source id ${sourceId}`);
    sourceIds.add(sourceId);
    recordImport(db, collection, sourceId, file, index, row);
  }
  return rows.length;
}

function importMeter(db: SqlDatabase, file: string, contents: string): number {
  let count = 0;
  const insert = db.prepare("INSERT OR IGNORE INTO meter_events(id, ts, route, network, amount_micros, ok, ms, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const occurrences = new Map<string, number>();
  for (const [lineIndex, line] of contents.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const sourceLine = `${file}:${lineIndex + 1}`;
    const value = jsonObject(parseJson(line, sourceLine), sourceLine) as Record<string, unknown>;
    if (typeof value.ts !== "string" || !Number.isFinite(Date.parse(value.ts))) throw new Error(`migration meter event ${sourceLine} has an invalid timestamp`);
    if (typeof value.route !== "string" || !/^((GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD) \/[A-Za-z0-9_./?=&%-]{1,140}|[A-Za-z0-9:_-]{1,160})$/.test(value.route)) throw new Error(`migration meter event ${sourceLine} has an invalid route`);
    if (typeof value.network !== "string" || !/^[A-Za-z0-9:_-]{1,80}$/.test(value.network)) throw new Error(`migration meter event ${sourceLine} has an invalid network`);
    if (typeof value.amountUsdc !== "number" || !Number.isFinite(value.amountUsdc) || value.amountUsdc < 0) throw new Error(`migration meter event ${sourceLine} has an invalid amount`);
    if (typeof value.ok !== "boolean") throw new Error(`migration meter event ${sourceLine} has an invalid status`);
    if (!Number.isSafeInteger(value.ms) || (value.ms as number) < 0) throw new Error(`migration meter event ${sourceLine} has an invalid duration`);
    if (value.ref !== undefined && (typeof value.ref !== "string" || value.ref.length > 64)) throw new Error(`migration meter event ${sourceLine} has an invalid reference`);
    const lineHash = sourceHash(line);
    const occurrence = occurrences.get(lineHash) ?? 0;
    occurrences.set(lineHash, occurrence + 1);
    // Hash plus occurrence is stable if rows are reordered while still
    // distinguishing two identical events in the same source file.
    const id = `meter-${lineHash.slice(0, 40)}-${occurrence}`;
    const amountUsdc = value.amountUsdc;
    const amountMicros = amountToMicros(amountUsdc, `${sourceLine} amountUsdc`);
    count += insert.run(id, value.ts, value.route, value.network, amountMicros, value.ok ? 1 : 0, value.ms, value.ref ?? "").changes;
  }
  return count;
}

function importSourceSnapshot(db: SqlDatabase, file: string, contents: string): number {
  const id = `snapshot-${file}-${sourceHash(contents).slice(0, 24)}`;
  const parsed = file.endsWith(".json") ? parseJson(contents, file) : { lines: contents.split(/\r?\n/).filter(Boolean).map((line) => parseJson(line, file)) };
  return db.prepare("INSERT OR IGNORE INTO source_snapshots(id, source, retrieved_at, schema_version, sha256, freshness, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id, file, new Date().toISOString(), "legacy-v1", sourceHash(contents), "unknown", JSON.stringify(parsed),
  ).changes;
}

function importArtifacts(db: SqlDatabase, sourceRoot: string): number {
  const examplesDir = [path.resolve(sourceRoot, "..", "examples"), path.resolve(sourceRoot, "examples")].find((candidate) => existsSync(candidate));
  if (!examplesDir) return 0;
  const files = readdirSync(examplesDir).sort();
  const insert = db.prepare("INSERT OR IGNORE INTO artifacts(id, unit_id, kind, path, sha256, schema_version, created_at, retention, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  let count = 0;
  for (const name of files) {
    const file = path.join(examplesDir, name);
    if (!statSync(file).isFile()) continue;
    const contents = readBounded(file);
    const sha = sourceHash(contents);
    count += insert.run(`artifact-legacy-${sha}`, "data", path.relative(process.cwd(), file), path.extname(name).slice(1) || "file", sha, "legacy-v1", new Date().toISOString(), "active", JSON.stringify({ imported: true })).changes;
  }
  return count;
}

function archiveSourceFiles(files: { file: string; relative: string; contents: string }[], databaseFile: string, importId: string): string {
  const archiveRoot = path.join(path.dirname(path.resolve(databaseFile)), "archive", importId);
  mkdirSync(archiveRoot, { recursive: true });
  for (const source of files) {
    const destination = path.join(archiveRoot, source.relative);
    mkdirSync(path.dirname(destination), { recursive: true });
    if (!existsSync(destination)) copyFileSync(source.file, destination, 0);
    const archived = readFileSync(destination, "utf8");
    if (sourceHash(archived) !== sourceHash(source.contents)) throw new Error(`migration archive hash mismatch: ${source.relative}`);
    chmodSync(destination, 0o444);
  }
  return path.relative(process.cwd(), archiveRoot);
}

export interface MigrationResult {
  importId: string;
  sourceHash: string;
  status: "completed" | "already-complete";
  counts: Record<string, number>;
}

export function migrateDirectory(sourceRoot: string, databaseFile: string): MigrationResult {
  const root = path.resolve(sourceRoot);
  const files = filesFor(root);
  const combinedHash = combinedSourceHash(files);
  const importId = `import-${combinedHash.slice(0, 24)}`;
  const resolvedDatabase = databaseFile === ":memory:" ? databaseFile : path.resolve(databaseFile);
  const db = openDatabase(resolvedDatabase, false);
  try {
    const prior = db.prepare("SELECT status, counts_json FROM import_runs WHERE source_hash=? AND status='completed' ORDER BY completed_at DESC LIMIT 1").get(combinedHash) as { status: "completed"; counts_json: string } | undefined;
    if (prior) return { importId, sourceHash: combinedHash, status: "already-complete", counts: JSON.parse(prior.counts_json) as Record<string, number> };

    const archivePath = archiveSourceFiles(files, resolvedDatabase, importId);
    const counts: Record<string, number> = {};
    const tx = db.transaction(() => {
      for (const file of files) {
        const hash = sourceHash(file.contents);
        db.prepare("INSERT OR IGNORE INTO source_snapshots(id, source, retrieved_at, schema_version, sha256, freshness, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
          `legacy-source-${file.relative}-${hash.slice(0, 24)}`, `legacy:${file.relative}`, new Date().toISOString(), "legacy-v1", hash, "unknown", JSON.stringify({ sourceFile: file.relative, bytes: Buffer.byteLength(file.contents, "utf8") }),
        );
      }
      const ledger = files.find((file) => file.relative === "ledger.json");
      if (ledger) {
        const legacy = parseJson(ledger.contents, ledger.relative) as LegacyLedger;
        counts.ledger = (legacy.spends?.length ?? 0) + (legacy.earns?.length ?? 0) + (legacy.trades?.length ?? 0);
        if (db.prepare("SELECT id FROM ledger_meta WHERE id=1").get()) existingLedgerMatches(db, legacy);
        else {
          const imported = importLegacyLedger(db, legacy, `migration:${combinedHash.slice(0, 16)}`);
          counts.ledger = imported.spends + imported.earns + imported.trades;
        }
      } else {
        // Empty-volume bootstrap is still a valid, balanced $100 control
        // plane. loadLedgerFromDatabase creates and journals that opening
        // state inside this same transaction.
        loadLedgerFromDatabase(db);
      }
      for (const file of files) {
        if (file.relative === "ledger.json") continue;
        if (file.relative === "meter.jsonl") {
          counts.meter = importMeter(db, file.relative, file.contents);
        } else if (file.relative === "recon.json" || file.relative === "scans.jsonl") {
          counts.snapshots = (counts.snapshots ?? 0) + importSourceSnapshot(db, file.relative, file.contents);
        } else if (file.relative.endsWith(".json")) {
          const collection = file.relative.slice(0, -5);
          counts[collection] = importArray(db, collection, file.relative, parseJson(file.contents, file.relative));
        } else {
          counts[file.relative] = file.contents.split(/\r?\n/).filter(Boolean).length;
          for (const [index, line] of file.contents.split(/\r?\n/).filter(Boolean).entries()) recordImport(db, file.relative, `${file.relative}:${index}`, file.relative, index, line);
        }
      }
      counts.artifacts = importArtifacts(db, root);
      if (!journalIsBalanced(db)) throw new Error("migration produced an unbalanced journal");
      db.prepare("INSERT INTO settings(key, value) VALUES ('migration_complete', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(combinedHash);
      db.prepare("INSERT INTO settings(key, value) VALUES ('migration_source', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(archivePath);
      db.prepare("INSERT INTO settings(key, value) VALUES ('migration_completed_at', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(new Date().toISOString());
      db.prepare("INSERT INTO import_runs(id, source_root, source_hash, started_at, completed_at, status, counts_json) VALUES (?, ?, ?, ?, ?, 'completed', ?)").run(importId, root, combinedHash, new Date().toISOString(), new Date().toISOString(), JSON.stringify(counts));
    });
    tx.immediate();
    return { importId, sourceHash: combinedHash, status: "completed", counts };
  } catch (error) {
    try {
      db.prepare("INSERT INTO import_runs(id, source_root, source_hash, started_at, completed_at, status, counts_json, error) VALUES (?, ?, ?, ?, ?, 'failed', '{}', ?)").run(`${importId}-failed-${Date.now()}`, root, combinedHash, new Date().toISOString(), new Date().toISOString(), safeErrorMessage(error));
    } catch {}
    throw error;
  } finally {
    db.close();
  }
}
