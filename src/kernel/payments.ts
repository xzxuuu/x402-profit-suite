import { getDatabase } from "./database.js";
import { listProducts } from "./catalog.js";

export interface RouteMetrics {
  route: string;
  productId?: string;
  calls: number;
  successes: number;
  failures: number;
  conversion: number;
  revenueUsdc: number;
}

/** Derive payment funnel metrics from append-only meter events and the catalog. */
export function paymentMetrics(): RouteMetrics[] {
  const products = listProducts();
  const productByRoute = new Map(products.map((product) => [product.route, product.id]));
  const rows = getDatabase().prepare("SELECT route, amount_micros, ok FROM meter_events ORDER BY route, ts, id").all() as { route: string; amount_micros: number; ok: number }[];
  const byRoute = new Map<string, RouteMetrics>();
  for (const row of rows) {
    const metric = byRoute.get(row.route) ?? { route: row.route, ...(productByRoute.has(row.route) ? { productId: productByRoute.get(row.route) } : {}), calls: 0, successes: 0, failures: 0, conversion: 0, revenueUsdc: 0 };
    metric.calls++;
    if (row.ok) {
      metric.successes++;
      metric.revenueUsdc = Math.round((metric.revenueUsdc + row.amount_micros / 1_000_000) * 100) / 100;
    } else metric.failures++;
    metric.conversion = metric.calls ? Math.round((metric.successes / metric.calls) * 10_000) / 100 : 0;
    byRoute.set(row.route, metric);
  }
  return [...byRoute.values()].sort((a, b) => a.route.localeCompare(b.route));
}
