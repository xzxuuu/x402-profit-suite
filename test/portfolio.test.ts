import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { insertEarn, recordSpendInDatabase } from "../src/kernel/accounting.js";
import { portfolioOverview } from "../src/kernel/portfolio.js";

test("portfolio overview keeps currencies separate and turns records into deterministic owner signals", () => {
  resetDatabaseForTests();
  const db = getDatabase();
  insertEarn(db, "seller", 60_000_000, "fixture", "payments", "portfolio:seller", "USDC");
  insertEarn(db, "bounty", 40_000_000, "fixture", "security", "portfolio:bounty", "USDC");
  insertEarn(db, "freelance", 25_000_000, "fixture", "freelance", "portfolio:freelance", "USD");
  recordSpendInDatabase(db, "ops", 7, "fixture", "payments");
  const before = db.prepare("SELECT total_changes() AS count").get();

  const result = portfolioOverview(db);

  assert.deepEqual(result.capital.cashBooks, [
    { currency: "USD", balance: "25.000000" },
    { currency: "USDC", balance: "193.000000" },
  ]);
  assert.equal(result.capital.totalPlanningEnvelopeUsdc, "100.000000");
  assert.deepEqual(result.capital.envelopes.find(row => row.unitId === "payments"), {
    unitId: "payments",
    name: "Payments",
    envelopeUsdc: "35.000000",
    portfolioSharePct: 35,
    spentUsdc: "7.000000",
    utilizationPct: 20,
    remainingUsdc: "28.000000",
    overEnvelope: false,
  });
  assert.deepEqual(result.concentration, [
    { currency: "USD", totalRecorded: "25.000000", sourceCount: 1, topSource: "freelance", topSharePct: 100, band: "concentrated" },
    { currency: "USDC", totalRecorded: "100.000000", sourceCount: 2, topSource: "seller", topSharePct: 60, band: "developing" },
  ]);
  assert.equal(result.scorecards.find(row => row.unitId === "payments")?.signal, "validate");
  assert.equal(result.scorecards.find(row => row.unitId === "payments")?.externalCustomerRecords, 0);
  assert.equal(result.scorecards.find(row => row.unitId === "data")?.signal, "explore");
  assert.equal(result.scorecards.find(row => row.unitId === "kernel")?.signal, "maintain");
  assert.deepEqual(db.prepare("SELECT total_changes() AS count").get(), before);
});

test.after(() => closeDatabaseForTests());
