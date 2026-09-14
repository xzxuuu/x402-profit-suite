import { getDatabase } from "./database.js";
import { PRODUCT_CATALOG } from "./catalog.js";

export interface RouteMetrics {
  route: string;
  productId: string;
  productName: string;
  price: string;
  calls: number;
  successes: number;
  failures: number;
  completionPct: number;
  meteredValueUsdc: string;
}

function priceMicros(price: string): bigint {
  const match = /^\$(\d+)(?:\.(\d{1,6}))?$/.exec(price);
  if (!match) throw new Error("catalog price is invalid");
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

function decimal(micros: bigint): string {
  return String(micros / 1_000_000n) + "." + (micros % 1_000_000n).toString().padStart(6, "0");
}

/** Derive product-only operational metrics from append-only meter events. */
export function paymentMetrics(): RouteMetrics[] {
  const products = PRODUCT_CATALOG;
  const productByRoute = new Map(products.map((product) => [product.route, product]));
  const rows = getDatabase().prepare("SELECT route, amount_micros, ok FROM meter_events ORDER BY route, ts, id").safeIntegers().all() as { route: string; amount_micros: bigint; ok: bigint }[];
  const byRoute = new Map(products.map((product) => [product.route, {
    route: product.route,
    productId: product.id,
    productName: product.name,
    price: product.price,
    calls: 0,
    successes: 0,
    failures: 0,
    completionPct: 0,
    meteredValueMicros: 0n,
  }]));
  for (const row of rows) {
    const metric = byRoute.get(row.route);
    const product = productByRoute.get(row.route);
    if (!metric || !product) continue;
    metric.calls++;
    if (row.ok) {
      metric.successes++;
      metric.meteredValueMicros += row.amount_micros === 0n ? priceMicros(product.price) : row.amount_micros;
    } else metric.failures++;
    metric.completionPct = metric.calls ? Math.round((metric.successes / metric.calls) * 10_000) / 100 : 0;
  }
  return [...byRoute.values()]
    .map(({ meteredValueMicros, ...metric }) => ({ ...metric, meteredValueUsdc: decimal(meteredValueMicros) }))
    .sort((a, b) => b.successes - a.successes || b.calls - a.calls || a.productName.localeCompare(b.productName));
}
