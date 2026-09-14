import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; className = ""; disabled = false;
  handlers: Record<string, () => Promise<void>> = {};
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  addEventListener(name: string, handler: () => Promise<void>) { this.handlers[name] = handler; }
  get childElementCount() { return this.children.length; }
}
const content = (node: Node): string => node.textContent + node.children.map(content).join(" ");

test("operator UI shows readable data, keeps evidence text-only, and clears stale content on failure", async () => {
  const ids = Object.fromEntries(["summary", "workspace-boundaries", "revenue", "work-list", "units", "product-performance", "audit-events", "artifact-summaries", "build-notes", "proposals", "approved", "refresh", "mode", "sync"].map(id => [id, new Node()]));
  let fail = false;
  const overview = { writeMode: false, revenue: { traffic: { requests: 8, successful: 2 }, earnings: [{ source: "seller", amount: "0.030001", currency: "USDC", count: 1 }], freelance: [] }, workspaceBoundaries: [{ label: "Financial execution", state: "Disabled", detail: "No transfers or trading.", tone: "guarded" }], freelanceNext: [{ id: "fixture", action: "obtain human review", status: "review", overdue: true, dueAt: "2026-01-01" }], units: [{ id: "data", name: "Data", mandate: "Fixture", status: "paused", defaultRisk: "low" }], paymentMetrics: [{ productName: "<img onerror=fixture>", route: "GET /api/fixture", price: "$0.02", calls: 4, successes: 1, completionPct: 25, meteredValueUsdc: "0.020000" }], recentEvents: [{ unitId: "data", actor: "owner", action: "<script>approved</script>", outcome: "completed", createdAt: "2026-01-01T00:00:00Z" }], artifactSummaries: [{ unitId: "data", kind: "<script>report</script>", sha256: "a".repeat(64), schemaVersion: "report-v1", createdAt: "2026-01-01T00:00:00Z", retention: "active", path: "private-path", metadata: "private-metadata" }], buildNotes: [{ shippedAt: "2026-09-14", commit: "abcdef0", title: "<script>fixture</script>", summary: "Reviewable release", areas: ["workspace"] }] };
  const proposals = [{ unitId: "data", actionType: "create_artifact", riskClass: "low", status: "pending_approval", expectedResult: "<img src=x onerror=alert(1)>", expiresAt: "2026-10-01", proposalHash: "fixture" }];
  vm.runInNewContext(readFileSync("public/ops/ops.js", "utf8"), {
    document: { getElementById: (id: string) => ids[id], createElement: () => new Node() },
    fetch: async (path: string) => { if (fail) throw new Error("fixture failure"); return { ok: true, json: async () => path.endsWith("overview") ? overview : proposals }; },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(content(ids.revenue), /0.030001 USDC/);
  assert.match(content(ids["workspace-boundaries"]), /Financial execution.*Disabled.*No transfers or trading/);
  assert.match(content(ids["work-list"]), /Obtain human review.*Overdue/);
  assert.match(content(ids.proposals), /<img src=x onerror=alert\(1\)>/);
  assert.ok(ids.units.children[0].children.some(node => node.className === "status stopped"));
  assert.match(content(ids["product-performance"]), /<img onerror=fixture>.*4.*1.*25%.*0.02 USDC metered value/);
  assert.match(content(ids["audit-events"]), /<script>approved<\/script>.*Owner.*Completed.*Data/);
  assert.match(content(ids["artifact-summaries"]), /<script>report<\/script>.*report-v1.*Stored SHA-256.*a{64}/);
  assert.ok(!content(ids["artifact-summaries"]).includes("private-path"));
  assert.ok(!content(ids["artifact-summaries"]).includes("private-metadata"));
  assert.match(content(ids["build-notes"]), /<script>fixture<\/script>.*Reviewable release.*Workspace/);
  assert.ok(!content(ids.proposals).includes("ApproveReject"));
  fail = true;
  await ids.refresh.handlers.click();
  assert.equal(ids.mode.textContent, "Disconnected");
  assert.match(content(ids["work-list"]), /Unavailable/);
  assert.ok(!content(ids.revenue).includes("0.030001"));
  assert.match(content(ids["product-performance"]), /Unavailable/);
  assert.match(content(ids["audit-events"]), /Unavailable/);
  assert.match(content(ids["artifact-summaries"]), /Unavailable/);
  assert.match(content(ids["build-notes"]), /Unavailable/);
  assert.match(content(ids["workspace-boundaries"]), /Unavailable/);
  assert.equal(ids.refresh.disabled, false);
});

test("operator workspace defines six focused navigation views", () => {
  const html = readFileSync("public/ops/index.html", "utf8");
  const source = readFileSync("public/ops/ops.js", "utf8");
  for (const view of ["overview", "revenue", "work", "governance", "evidence", "system"]) {
    assert.match(html, new RegExp('data-view="' + view + '"'));
    assert.match(html, new RegExp('data-view-target="' + view + '"'));
  }
  assert.match(source, /selectView/);
  assert.match(source, /history\.replaceState/);
});
