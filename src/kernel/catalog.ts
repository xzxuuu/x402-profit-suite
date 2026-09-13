import { PRICES } from "../config.js";
import { getDatabase, withWriteTransaction } from "./database.js";
import type { UnitId } from "./types.js";

export interface ProductDefinition {
  id: string;
  unitId: UnitId;
  name: string;
  route: string;
  version: string;
  schemaVersion: string;
  sources: string[];
  deliveryFormats: ("json" | "markdown" | "csv" | "report-bundle")[];
  price: string;
}

// This is metadata for the existing public routes only. It is not a second
// pricing or routing layer, so adding a product record cannot add a public API.
export const PRODUCT_CATALOG: readonly ProductDefinition[] = [
  { id: "product-summarize", unitId: "data", name: "URL summary", route: "GET /api/summarize", version: "1.0.0", schemaVersion: "summarize-v1", sources: ["requested-public-url"], deliveryFormats: ["json"], price: PRICES["GET /api/summarize"] },
  { id: "product-github-stats", unitId: "data", name: "GitHub repository stats", route: "GET /api/github-stats", version: "1.0.0", schemaVersion: "github-stats-v1", sources: ["api.github.com"], deliveryFormats: ["json", "csv"], price: PRICES["GET /api/github-stats"] },
  { id: "product-signal-pack", unitId: "data", name: "Market signal pack", route: "GET /api/signal-pack", version: "1.0.0", schemaVersion: "signal-pack-v1", sources: ["api.coingecko.com"], deliveryFormats: ["json", "csv"], price: PRICES["GET /api/signal-pack"] },
  { id: "product-readme-audit", unitId: "data", name: "README audit", route: "GET /api/readme-audit", version: "1.0.0", schemaVersion: "readme-audit-v1", sources: ["api.github.com"], deliveryFormats: ["json", "markdown"], price: PRICES["GET /api/readme-audit"] },
  { id: "product-summarize-batch", unitId: "data", name: "Batch summary", route: "POST /api/summarize-batch", version: "1.0.0", schemaVersion: "summarize-batch-v1", sources: ["requested-public-urls"], deliveryFormats: ["json", "markdown"], price: PRICES["POST /api/summarize-batch"] },
  { id: "product-arb-scan", unitId: "data", name: "Paper spread scan", route: "GET /api/arb-scan", version: "1.0.0", schemaVersion: "arb-scan-v1", sources: ["api.coingecko.com", "api.dexscreener.com"], deliveryFormats: ["json", "csv"], price: PRICES["GET /api/arb-scan"] },
  { id: "product-treasury-quote", unitId: "treasury", name: "Read-only treasury quote", route: "GET /api/treasury-quote", version: "1.0.0", schemaVersion: "treasury-quote-v1", sources: ["aave-public-markets"], deliveryFormats: ["json", "markdown"], price: PRICES["GET /api/treasury-quote"] },
];

export function ensureProductCatalog(): void {
  withWriteTransaction((db) => {
    const insert = db.prepare(`
      INSERT INTO product_catalog(id, unit_id, name, version, status, schema_json, source_refs_json, created_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        unit_id=excluded.unit_id, name=excluded.name, version=excluded.version,
        status=excluded.status, schema_json=excluded.schema_json, source_refs_json=excluded.source_refs_json
    `);
    for (const product of PRODUCT_CATALOG) {
      insert.run(product.id, product.unitId, product.name, product.version, JSON.stringify({ route: product.route, schemaVersion: product.schemaVersion, formats: product.deliveryFormats, price: product.price }), JSON.stringify(product.sources), new Date().toISOString());
    }
  });
}

export function listProducts(): ProductDefinition[] {
  const rows = getDatabase().prepare("SELECT id, unit_id, name, version, schema_json, source_refs_json FROM product_catalog ORDER BY id").all() as { id: string; unit_id: ProductDefinition["unitId"]; name: string; version: string; schema_json: string; source_refs_json: string }[];
  return rows.map((row) => {
    const schema = JSON.parse(row.schema_json) as { route: string; schemaVersion: string; formats: ProductDefinition["deliveryFormats"]; price: string };
    return { id: row.id, unitId: row.unit_id, name: row.name, route: schema.route, version: row.version, schemaVersion: schema.schemaVersion, sources: JSON.parse(row.source_refs_json) as string[], deliveryFormats: schema.formats, price: schema.price };
  });
}
