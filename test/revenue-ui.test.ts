import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; value = "calls"; scope = "";
  handlers: Record<string, () => void> = {};
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  addEventListener(event: string, handler: () => void) { this.handlers[event] = handler; }
}
const content = (node: Node): string => node.textContent + node.children.map(content).join(" ");
function setup() {
  const ids = Object.fromEntries(["revenue", "workflow-values", "product-performance", "product-sort", "receipt-classifications", "reviewed-evidence", "receipt-review-queue", "revenue-legacy-v1", "revenue-opportunity-mode", "revenue-opportunity-summary", "revenue-opportunity-cards", "revenue-opportunity-runs", "crypto-opportunity-mode", "crypto-opportunity-summary", "crypto-opportunity-cards", "crypto-opportunity-runs", "security-opportunity-mode", "security-opportunity-summary", "security-opportunity-cards", "security-opportunity-runs"].map(id => [id, new Node()]));
  const context = vm.createContext({}); vm.runInContext(readFileSync("public/ops/revenue.js", "utf8"), context);
  const api = (context as any).BHRevenue;
  const controller = api.create({ byId: (id: string) => ids[id], element: (_tag: string, _cls: string, value = "") => Object.assign(new Node(), { textContent: String(value) }), human: (v: unknown) => String(v), amount: (v: unknown) => String(v), percent: (v: unknown) => `${v}%` });
  return { ids, api, controller };
}
const product = (route: string, calls: number, money = "0.000001") => ({ route, productName: route, calls, successes: calls, completionPct: 100, price: "$0.01", meteredValueUsdc: money });

test("receipt queue distinguishes unavailable and empty, renders text and clears private content", () => {
  const { controller, ids } = setup();
  controller.update({}, []);
  assert.match(content(ids["receipt-review-queue"]), /unavailable/);
  controller.update({ receiptReviewQueue: { total: 0, limit: 20, items: [] } }, []);
  assert.match(content(ids["receipt-review-queue"]), /not evidence of independent customer demand/);
  controller.update({ receiptReviewQueue: { total: 1, limit: 20, items: [{ unitId: "payments", amount: "0.02", currency: "USDC", reason: "missing_classification", recordedAt: "today", nextStep: "<script>inert</script>", fingerprint: "abc" }] } }, []);
  assert.match(content(ids["receipt-review-queue"]), /1 of 1.*<script>inert<\/script>.*abc/);
  controller.clear("Sign in required");
  assert.equal(content(ids["receipt-review-queue"]), "Sign in required");
});

test("product sorting is numeric, stable, non-mutating and precise beyond Number money limits", () => {
  const { api } = setup();
  const rows = [product("z", 2, "9007199254.740992"), product("b", 10, "9007199254.740993"), product("a", 10, "1.000000")];
  assert.equal(api.sortedProducts(rows, "calls").map((r: any) => r.route).join(), "a,b,z");
  assert.equal(api.sortedProducts(rows, "meteredValueUsdc").map((r: any) => r.route).join(), "b,z,a");
  assert.equal(rows.map(row => row.route).join(), "z,b,a");
  assert.equal(api.sortedProducts([product("none", 0), product("some", 1)], "completionPct")[0].route, "some");
});

test("currency totals stay exact and job values remain outside recorded earnings", () => {
  const { controller, ids } = setup();
  controller.update({ earnings: [{ source: "one", amount: "9007199254.740992", currency: "USDC", count: 1 }, { source: "two", amount: "0.000001", currency: "USDC", count: 1 }, { source: "three", amount: "1.000000", currency: "USD", count: 1 }], freelance: [{ status: "lead", amount: "55.123456", currency: "USD", count: 1 }] }, []);
  assert.match(content(ids.revenue), /9007199254.740993 USDC/);
  assert.match(content(ids.revenue), /1.000000 USD/);
  assert.doesNotMatch(content(ids.revenue), /55.123456/);
  assert.match(content(ids["workflow-values"]), /55.123456 USD/);
  assert.equal(ids.revenue.children.length, 2);
});

test("zero requests have no completion rate and clearing prevents sorting from restoring private data", () => {
  const { controller, ids } = setup();
  controller.update({ earnings: [], freelance: [] }, [product("zero", 0)]);
  assert.doesNotMatch(content(ids["product-performance"]), /100%/);
  assert.match(content(ids["product-performance"]), /—/);
  assert.match(content(ids.revenue), /No earnings/);
  controller.clear("Sign in required"); ids["product-sort"].handlers.change();
  assert.equal(content(ids["product-performance"]), "Sign in required");
});

test("receipt interpretation and reviewed handoff remain separate, text-only, and cleared on sign out", () => {
  const {controller, ids} = setup();
  controller.update({earnings: [{source: "seller", amount: "0.090000", currency: "USDC", count: 4}], receiptClasses: {eligibleExternalUsdc: "0.000000", thresholdUsdc: "500.000000", canFund: false, basis: "Owner tests excluded", groups: [{category: "owner_test", currency: "USDC", amount: "0.090000", count: 4}]}, reviewedEvidence: {approvedAt: "2026-09-19", appliedCount: 4, expectedCount: 4, finding: "<script>inert receipt</script>", records: [{transaction: "javascript:alert(1)", state: "applied"}], solana: "Solana attempt stopped"}}, []);
  assert.match(content(ids.revenue), /0.090000/);
  assert.match(content(ids["receipt-classifications"]), /0.000000 USDC.*500.000000 USDC.*Not eligible/);
  assert.match(content(ids["reviewed-evidence"]), /4 of 4.*<script>inert receipt<\/script>.*Solana attempt stopped/);
  assert.doesNotMatch(content(ids["reviewed-evidence"]), /javascript:/);
  controller.clear("Sign in required");
  assert.equal(content(ids["receipt-classifications"]), "Sign in required");
  assert.equal(content(ids["reviewed-evidence"]), "Sign in required");
});

test("opportunity pipeline renders evidence and owner gates as text, separates estimates from earnings, and clears on sign out", () => {
  const { controller, ids } = setup();
  const pipeline = {
    enabled: false,
    schedule: "Daily at 09:00 Europe/Amsterdam; local artifacts only.",
    latestRun: { status: "skipped", scheduledDay: "2026-09-20", timezone: "Europe/Amsterdam", policyVerdict: "skip", reason: "No paid path yet.", opportunityCount: 2, artifactCreated: false, inputSha256: "a".repeat(64) },
    opportunities: [{ rank: 1, unitId: "data", offerKey: "crypto-intelligence", buyerHypothesis: "Research buyers", offerHypothesis: "<script>not executable</script>", status: "insufficient_data", freshness: "missing", statusReason: "No verified buyer receipt.", pricingHypothesis: "Price unknown.", artifactAvailable: false, evidence: [{ label: "Buyer receipts", source: "local review", observedAt: null, ageSeconds: null, freshness: "missing", fact: "Meter activity is not customer demand." }], ownerInputNeeded: ["Validate a real buyer."], knownCosts: ["No external spend."], unknownCosts: ["Owner time."], policyGates: [{ label: "Verified paid demand", state: "unknown", reason: "<img src=x onerror=bad>" }], rankFactors: { timeToCashDays: null, deliveryReadiness: 20, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "medium" } }],
    recentRuns: [{ status: "skipped", scheduledDay: "2026-09-20", policyVerdict: "skip", opportunityCount: 2, artifactCreated: false, modelUsed: false, reason: "No paid path yet.", inputSha256: "b".repeat(64) }],
    legacyV1: { readOnly: true, runs: 4, opportunities: 16 },
  };
  controller.update({ earnings: [{ source: "seller", amount: "0.000001", currency: "USDC", count: 1 }], freelance: [] }, [], pipeline);
  assert.match(content(ids["revenue-opportunity-mode"]), /Daily scan disabled/);
  assert.match(content(ids["revenue-opportunity-summary"]), /2026-09-20.*2 unit opportunities.*No paid path yet/);
  assert.match(content(ids["revenue-legacy-v1"]), /4 runs.*16 opportunities.*read-only/);
  assert.match(content(ids["revenue-opportunity-cards"]), /crypto-intelligence.*<script>not executable<\/script>.*No verified buyer receipt.*Validate a real buyer.*unknown.*onerror=bad/);
  assert.match(content(ids["revenue-opportunity-runs"]), /2026-09-20.*skipped.*No paid path yet/);
  assert.doesNotMatch(content(ids.revenue), /No verified buyer receipt/);
  controller.update({ earnings: [], freelance: [] }, [], { ...pipeline, enabled: true, latestRun: null, recentRuns: [] });
  assert.match(content(ids["revenue-opportunity-mode"]), /Daily scan enabled/);
  assert.match(content(ids["revenue-opportunity-summary"]), /No scan recorded yet.*enabled.*next scheduled time/);
  assert.doesNotMatch(content(ids["revenue-opportunity-summary"]), /default-off/);
  controller.clear("Sign in required");
  for (const id of ["revenue-opportunity-mode", "revenue-opportunity-summary", "revenue-opportunity-cards", "revenue-opportunity-runs"]) assert.equal(content(ids[id]), "Sign in required");
  assert.equal(content(ids["revenue-legacy-v1"]), "Sign in required");
});

test("active opportunity surfaces separate Crypto Intelligence from exact-scope Security and leave other lanes archived", () => {
  const { controller, ids } = setup();
  const opportunity = (unitId: string, offerKey: string) => ({ rank: 1, unitId, offerKey, buyerHypothesis: `${unitId} buyer`, offerHypothesis: `${unitId} local-only hypothesis`, status: "insufficient_data", freshness: "missing", statusReason: `${unitId} needs evidence`, pricingHypothesis: "Unknown", artifactAvailable: false, evidence: [], ownerInputNeeded: [`Review ${unitId}`], knownCosts: [], unknownCosts: [], policyGates: [], rankFactors: {} });
  const pipeline = { enabled: true, schedule: "Daily local-only", latestRun: null, opportunities: [opportunity("data", "crypto-brief"), opportunity("security", "authorized-triage"), opportunity("freelance", "generic-marketplace")], recentRuns: [] };
  controller.updateFocus(pipeline);
  assert.match(content(ids["crypto-opportunity-cards"]), /crypto-brief.*data local-only hypothesis/);
  assert.doesNotMatch(content(ids["crypto-opportunity-cards"]), /authorized-triage|generic-marketplace/);
  assert.match(content(ids["security-opportunity-cards"]), /authorized-triage.*security local-only hypothesis/);
  assert.doesNotMatch(content(ids["security-opportunity-cards"]), /crypto-brief|generic-marketplace/);
  assert.match(content(ids["crypto-opportunity-mode"]), /Daily scan enabled/);
  controller.clear("Sign-in required");
  assert.equal(content(ids["crypto-opportunity-cards"]), "Sign-in required");
  assert.equal(content(ids["security-opportunity-cards"]), "Sign-in required");
});
