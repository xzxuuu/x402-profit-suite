import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { paymentMetrics } from "../src/kernel/payments.js";

test("product performance is exact, catalog-bounded, and labels completed meter value separately", () => {
  resetDatabaseForTests();
  assert.equal((getDatabase().prepare("SELECT COUNT(*) AS count FROM product_catalog").get() as { count: number }).count, 0);
  const insert = getDatabase().prepare("INSERT INTO meter_events(id, ts, route, network, amount_micros, ok, ms, ref) VALUES (?, '2026-01-01', ?, 'eip155:8453', ?, ?, 1, '')");
  insert.run("success", "GET /api/github-stats", 0, 1);
  insert.run("success-micro", "GET /api/github-stats", 1, 1);
  insert.run("failure", "GET /api/github-stats", 20_000, 0);
  insert.run("unknown", "GET /api/not-a-product", 100_000, 1);

  const metrics = paymentMetrics();
  assert.equal(metrics.length, 7);
  assert.ok(!metrics.some((metric) => metric.route.includes("not-a-product")));
  assert.deepEqual(metrics[0], {
    route: "GET /api/github-stats",
    productId: "product-github-stats",
    productName: "GitHub repository stats",
    price: "$0.02",
    calls: 3,
    successes: 2,
    failures: 1,
    completionPct: 66.67,
    meteredValueUsdc: "0.020001",
  });
  assert.ok(metrics.slice(1).every((metric) => metric.calls === 0 && metric.meteredValueUsdc === "0.000000"));
});

test.after(() => closeDatabaseForTests());
