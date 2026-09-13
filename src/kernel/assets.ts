import crypto from "node:crypto";
import { getDatabase, withWriteTransaction } from "./database.js";
import type { AssetLot } from "./types.js";

function parseLot(row: any): AssetLot {
  return { id: row.id, unitId: row.unit_id, asset: row.asset, chain: row.chain, quantityAtomic: row.quantity_atomic, decimals: row.decimals, ...(row.mark_usd_micros === null ? {} : { markUsdMicros: row.mark_usd_micros }), asOf: row.as_of, source: row.source, classification: row.classification };
}

export interface RecordAssetLotInput {
  id?: string;
  unitId: AssetLot["unitId"];
  asset: string;
  chain: string;
  quantityAtomic: string;
  decimals: number;
  markUsdMicros?: number;
  asOf?: string;
  source: string;
  classification: AssetLot["classification"];
}

export function recordAssetLot(input: RecordAssetLotInput): AssetLot {
  if (input.unitId === "markets" && input.classification !== "paper") throw new Error("markets asset lots must be paper-only");
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(input.asset) || !/^[A-Za-z0-9:_-]{1,80}$/.test(input.chain)) throw new Error("asset identity is invalid");
  if (!/^\d{1,78}$/.test(input.quantityAtomic) || input.quantityAtomic === "0") throw new Error("asset quantity must be a positive atomic string");
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 18) throw new Error("asset decimals are invalid");
  if (input.markUsdMicros !== undefined && (!Number.isSafeInteger(input.markUsdMicros) || input.markUsdMicros < 0)) throw new Error("asset mark is invalid");
  const lot: AssetLot = { id: input.id ?? `lot-${crypto.randomUUID()}`, unitId: input.unitId, asset: input.asset, chain: input.chain, quantityAtomic: input.quantityAtomic, decimals: input.decimals, ...(input.markUsdMicros === undefined ? {} : { markUsdMicros: input.markUsdMicros }), asOf: input.asOf ?? new Date().toISOString(), source: input.source.slice(0, 240), classification: input.classification };
  if (!Number.isFinite(Date.parse(lot.asOf))) throw new Error("asset asOf is invalid");
  return withWriteTransaction((db) => {
    db.prepare("INSERT INTO asset_lots(id, unit_id, asset, chain, quantity_atomic, decimals, mark_usd_micros, as_of, source, classification) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(lot.id, lot.unitId, lot.asset, lot.chain, lot.quantityAtomic, lot.decimals, lot.markUsdMicros ?? null, lot.asOf, lot.source, lot.classification);
    return lot;
  });
}

export function listAssetLots(unitId?: AssetLot["unitId"]): AssetLot[] {
  const rows = (unitId ? getDatabase().prepare("SELECT * FROM asset_lots WHERE unit_id=? ORDER BY as_of DESC").all(unitId) : getDatabase().prepare("SELECT * FROM asset_lots ORDER BY as_of DESC").all()) as any[];
  return rows.map(parseLot);
}

export interface PaperPositionInput {
  id?: string;
  asset: string;
  chain: string;
  side: "long" | "short";
  quantityAtomic: string;
  decimals: number;
  entryUsdMicros: number;
}

export function openPaperPosition(input: PaperPositionInput) {
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(input.asset) || !/^[A-Za-z0-9:_-]{1,80}$/.test(input.chain)) throw new Error("paper position identity is invalid");
  if (!/^\d{1,78}$/.test(input.quantityAtomic) || input.quantityAtomic === "0") throw new Error("paper position quantity is invalid");
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 18 || !Number.isSafeInteger(input.entryUsdMicros) || input.entryUsdMicros <= 0) throw new Error("paper position terms are invalid");
  const position = { id: input.id ?? `paper-${crypto.randomUUID()}`, unitId: "markets" as const, asset: input.asset, chain: input.chain, side: input.side, quantityAtomic: input.quantityAtomic, decimals: input.decimals, entryUsdMicros: input.entryUsdMicros, status: "open" as const, openedAt: new Date().toISOString(), pnlMicros: 0 };
  return withWriteTransaction((db) => {
    db.prepare("INSERT INTO paper_positions(id, unit_id, asset, chain, side, quantity_atomic, decimals, entry_usd_micros, status, opened_at, pnl_micros) VALUES (?, 'markets', ?, ?, ?, ?, ?, ?, 'open', ?, 0)").run(position.id, position.asset, position.chain, position.side, position.quantityAtomic, position.decimals, position.entryUsdMicros, position.openedAt);
    return position;
  });
}

export function listPaperPositions() {
  return getDatabase().prepare("SELECT id, unit_id AS unitId, asset, chain, side, quantity_atomic AS quantityAtomic, decimals, entry_usd_micros AS entryUsdMicros, status, opened_at AS openedAt, closed_at AS closedAt, pnl_micros AS pnlMicros FROM paper_positions ORDER BY opened_at DESC").all();
}
