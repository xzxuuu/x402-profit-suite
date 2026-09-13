import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";

export interface StoredRecord<T> {
  collection: string;
  sourceId: string;
  sourceFile: string;
  sourceIndex: number;
  value: T;
}

function parse<T>(row: { collection: string; source_id: string; source_file: string; source_index: number; payload_json: string }): StoredRecord<T> {
  return {
    collection: row.collection,
    sourceId: row.source_id,
    sourceFile: row.source_file,
    sourceIndex: row.source_index,
    value: JSON.parse(row.payload_json) as T,
  };
}

export function listRecords<T>(collection: string): StoredRecord<T>[] {
  const rows = getDatabase().prepare("SELECT collection, source_id, source_file, source_index, payload_json FROM import_records WHERE collection=? ORDER BY source_index, source_id").all(collection) as { collection: string; source_id: string; source_file: string; source_index: number; payload_json: string }[];
  return rows.map((row) => parse<T>(row));
}

export function getRecord<T>(collection: string, sourceId: string): StoredRecord<T> | undefined {
  const row = getDatabase().prepare("SELECT collection, source_id, source_file, source_index, payload_json FROM import_records WHERE collection=? AND source_id=?").get(collection, sourceId) as { collection: string; source_id: string; source_file: string; source_index: number; payload_json: string } | undefined;
  return row ? parse<T>(row) : undefined;
}

export function putRecord<T>(collection: string, sourceId: string, value: T, sourceFile = "runtime", sourceIndex = Date.now()): StoredRecord<T> {
  const payload = JSON.stringify(value);
  return withWriteTransaction((db) => {
    db.prepare(`
      INSERT INTO import_records(collection, source_id, source_file, source_index, payload_json, imported_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(collection, source_id) DO UPDATE SET
        source_file=excluded.source_file, source_index=excluded.source_index,
        payload_json=excluded.payload_json, imported_at=excluded.imported_at
    `).run(collection, sourceId, sourceFile, sourceIndex, payload, new Date().toISOString());
    return { collection, sourceId, sourceFile, sourceIndex, value };
  });
}

export function newRecordId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function updateRecord<T extends object>(collection: string, sourceId: string, update: (current: T) => T): StoredRecord<T> {
  return withWriteTransaction((db) => {
    const row = db.prepare("SELECT collection, source_id, source_file, source_index, payload_json FROM import_records WHERE collection=? AND source_id=?").get(collection, sourceId) as { collection: string; source_id: string; source_file: string; source_index: number; payload_json: string } | undefined;
    if (!row) throw new Error(`record not found: ${collection}/${sourceId}`);
    const current = JSON.parse(row.payload_json) as T;
    const value = update(current);
    db.prepare("UPDATE import_records SET payload_json=?, imported_at=? WHERE collection=? AND source_id=?").run(JSON.stringify(value), new Date().toISOString(), collection, sourceId);
    return { collection, sourceId, sourceFile: row.source_file, sourceIndex: row.source_index, value };
  });
}
