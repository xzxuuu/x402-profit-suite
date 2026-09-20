import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  dataset: Record<string, string> = {};
  children: Node[] = []; textContent = ""; className = ""; disabled = false; style: Record<string, string> = {};
  handlers: Record<string, () => Promise<void>> = {};
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  setAttribute(_name: string, _value: string) {}
  addEventListener(name: string, handler: () => Promise<void>) { this.handlers[name] = handler; }
  get childElementCount() { return this.children.length; }
}
const content = (node: Node): string => node.textContent + node.children.map(content).join(" ");

test("operator UI shows readable data, keeps evidence text-only, and clears stale content on failure", async () => {
  const ids = Object.fromEntries(["summary", "workspace-boundaries", "revenue", "revenue-legacy-v1", "work-list", "units", "product-performance", "revenue-opportunity-mode", "revenue-opportunity-summary", "revenue-opportunity-cards", "revenue-opportunity-runs", "research-agent-runs", "audit-events", "artifact-summaries", "build-notes", "capital-books", "revenue-concentration", "capital-envelopes", "capital-doctrine", "portfolio-scorecards", "decision-briefs", "autonomy-runs", "envelope-total", "governance-debt-total", "governance-debt-counts", "governance-debt-items", "proposals", "approved", "refresh", "mode", "sync"].map(id => [id, new Node()]));
  let fail = false;
  const overview = { writeMode: false, revenue: { traffic: { requests: 8, successful: 2 }, earnings: [{ source: "seller", amount: "0.030001", currency: "USDC", count: 1 }], freelance: [] }, portfolio: { capital: { cashBooks: [{ currency: "USDC", balance: "99.000000" }], totalPlanningEnvelopeUsdc: "100.000000", envelopes: [{ name: "Payments", envelopeUsdc: "35.000000", portfolioSharePct: 35, spentUsdc: "1.000000", utilizationPct: 2.85, remainingUsdc: "34.000000", overEnvelope: false }], doctrine: [{ name: "Proof before scale", rule: "Use paid evidence." }] }, concentration: [{ currency: "USDC", totalRecorded: "0.030001", sourceCount: 1, topSource: "seller", topSharePct: 100, band: "concentrated" }], scorecards: [{ name: "Payments", role: "core", status: "active", signal: "compound", rationale: "Recorded earnings exist.", evidence: { earnRecords: 1, completedProposals: 0, activeArtifacts: 0, openWork: 0, successfulRequests: 2 }, review: { period: "2026-Q3", decision: "increase_attention", thesis: "Small APIs can win", milestone: "Three paid customers", nextReviewAt: "2026-12-15T00:00:00.000Z", state: "scheduled" } }] }, workspaceBoundaries: [{ label: "Financial execution", state: "Disabled", detail: "No transfers or trading.", tone: "guarded" }], freelanceNext: [{ id: "fixture", action: "obtain human review", status: "review", overdue: true, dueAt: "2026-01-01" }], units: [{ id: "data", name: "Data", mandate: "Fixture", status: "paused", defaultRisk: "low" }], paymentMetrics: [{ productName: "<img onerror=fixture>", route: "GET /api/fixture", price: "$0.02", calls: 4, successes: 1, completionPct: 25, meteredValueUsdc: "0.020000" }], recentEvents: [{ unitId: "data", actor: "owner", action: "<script>approved</script>", outcome: "completed", createdAt: "2026-01-01T00:00:00Z" }], artifactSummaries: [{ unitId: "data", kind: "<script>report</script>", sha256: "a".repeat(64), schemaVersion: "report-v1", createdAt: "2026-01-01T00:00:00Z", retention: "active", path: "private-path", metadata: "private-metadata" }], buildNotes: [{ shippedAt: "2026-09-14", commit: "abcdef0", title: "<script>fixture</script>", summary: "Reviewable release", areas: ["workspace"] }] };
  (overview as any).revenuePipeline = { enabled: false, timezone: "Europe/Amsterdam", schedule: "Daily local-only", latestRun: { status: "skipped", scheduledDay: "2026-09-20", timezone: "Europe/Amsterdam", policyVerdict: "skip", reason: "Demand not verified.", opportunityCount: 2, artifactCreated: false, inputSha256: "c".repeat(64) }, opportunities: [{ rank: 1, unitId: "data", offerKey: "market-intelligence", buyerHypothesis: "Research buyers", offerHypothesis: "<script>no execution</script>", status: "insufficient_data", freshness: "missing", statusReason: "External receipt required.", pricingHypothesis: "Price unvalidated.", artifactAvailable: false, evidence: [], ownerInputNeeded: ["Confirm buyer."], knownCosts: ["No external spend."], unknownCosts: ["Owner time."], policyGates: [{ label: "Paid demand", state: "unknown", reason: "Missing evidence." }], rankFactors: { timeToCashDays: null, deliveryReadiness: 1, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "medium" } }], recentRuns: [{ status: "skipped", scheduledDay: "2026-09-20", policyVerdict: "skip", opportunityCount: 2, artifactCreated: false, modelUsed: false, reason: "Demand not verified.", inputSha256: "d".repeat(64) }], legacyV1: { readOnly: true, runs: 8, opportunities: 24 }, accountingSeparation: "Not recognized revenue.", externalEffects: {} };
  overview.portfolio.scorecards.push({ name: "Data", role: "core", status: "active", signal: "hold", rationale: "The latest milestone was missed.", evidence: { earnRecords: 0, completedProposals: 0, activeArtifacts: 1, openWork: 0, successfulRequests: 0 }, review: { period: "2026-Q3", decision: "continue", thesis: "Reports can sell", milestone: "One paid report", nextReviewAt: "2026-12-15T00:00:00.000Z", state: "missed", outcome: { status: "missed", note: "No paid report", evidenceCount: 0, recordedAt: "2026-12-14T00:00:00.000Z" } } } as any);
  (overview.portfolio as any).governanceDebt = { total: 2, counts: { overdueOutcomes: 1, dueReviews: 0, followUps: 1, unreviewedUnits: 0 }, items: [{ unitName: "Payments", unitStatus: "active", kind: "overdue_outcome", period: "2026-Q2", dueAt: "2026-08-01T00:00:00.000Z", daysOverdue: 49 }, { unitName: "Data", unitStatus: "active", kind: "follow_up", period: "2026-Q3", dueAt: null, daysOverdue: null }] };
  (overview.portfolio as any).decisionBriefs = [{ unitName: "Payments", status: "active", prompt: "investigate", reason: "Check paid proof.", budget: { spentUsdc: "1.000000", envelopeUsdc: "35.000000", overEnvelope: false }, sinceReview: { period: "2026-Q3", delta: { earnRecords: 1, completedProposals: 0, activeArtifacts: 0, openWork: 0, successfulRequests: 2 } }, currentMilestone: { description: "Three paid customers", nextReviewAt: "2026-12-15T00:00:00.000Z", outcome: null }, proofFor: ["One recorded earning."], proofAgainst: [], missingEvidence: ["Repeatability unproven."], ownerDecision: "continue" }];
  (overview as any).autonomyRuns = [{ unitId: "payments", action: "autonomy_assessment", verdict: "eligible", status: "completed", reason: "Synthetic decision", startedAt: "2026-09-19T12:00:00Z", shadow: [{ lane: "spot", verdict: "insufficient_data", reason: "Quote unavailable", proposedSizeUsdc: "5.000000", source: "paper scanner", ageSeconds: null, costs: "Unverified", gates: ["No live trading"] }] }];
  (overview as any).researchAgentRuns = [{
    status: "completed", startedAt: "2026-09-20T12:00:00Z", completedAt: "2026-09-20T12:00:04Z", policyVersion: "local-research-v3", policyVerdict: "allow_local_research", selectedActions: ["collect_crypto_reference", "profile_base_token", "profile_pump_fun_mint", "review_local_source", "publish_live"], inputSha256: "f".repeat(64), reason: "Focused local research completed.", externalEffects: { publicReadRequests: 13, targetRequests: 0 }, runKey: "private-run-key", id: "private-run-id",
    lanes: [
      { lane: "crypto-intelligence", status: "completed", verdict: "observed", reason: "Fixed public quote collection.", evidenceAgeSeconds: 0, observedCount: 3, missingCount: 0, findingCount: 0, sourceSnapshotSha256: "a".repeat(64), sourceSnapshotId: "private-source-id", artifact: { kind: "crypto_reference_brief", sha256: "b".repeat(64), createdAt: "2026-09-20T12:00:03Z", id: "private-artifact-id", path: "/Users/m/private/secret.json", content: "private artifact contents" } },
      { lane: "base-token-profile", status: "completed", verdict: "observed", reason: "Exact contract observed at a pinned Base block.", evidenceAgeSeconds: 0, observedCount: 8, missingCount: 0, findingCount: 0, sourceSnapshotSha256: "e".repeat(64), artifact: { kind: "base_token_profile", sha256: "9".repeat(64), createdAt: "2026-09-20T12:00:04Z" } },
      { lane: "pump-fun-mint-profile", status: "completed", verdict: "observed", evidenceAgeSeconds: 0, observedCount: 9, missingCount: 0, findingCount: 0, sourceSnapshotSha256: "1".repeat(64), artifact: { kind: "pump_fun_mint_profile", sha256: "2".repeat(64), createdAt: "2026-09-20T12:00:04Z" } },
      { lane: "authorized-security", status: "completed", verdict: "observed", reason: "Local scan completed at /Users/m/Desktop/x402/src/secret.ts.", evidenceAgeSeconds: 0, observedCount: 42, missingCount: 0, findingCount: 2, sourceSnapshotSha256: "c".repeat(64), sourceSnippet: "private source snippet", artifact: { kind: "local_security_review", sha256: "d".repeat(64), createdAt: "2026-09-20T12:00:04Z", id: "private-artifact-id-2" } },
      { lane: "not-rendered-lane", status: "completed", verdict: "observed", reason: "Beyond lane limit.", evidenceAgeSeconds: 0, observedCount: 999, missingCount: 0, findingCount: 0 },
    ],
  }, {
    status: "skipped", startedAt: "2026-09-19T12:00:00Z", policyVersion: "local-research-v1", policyVerdict: "skip", selectedActions: ["untrusted_action"], lanes: [], externalEffects: { publicReadRequests: 0, targetRequests: 0 },
  }];
  const populatedResearchAgentRuns = (overview as any).researchAgentRuns;
  const proposals = [{ unitId: "data", actionType: "create_artifact", riskClass: "low", status: "pending_approval", expectedResult: "<img src=x onerror=alert(1)>", expiresAt: "2026-10-01", proposalHash: "fixture" }];
  Object.assign((overview as any).autonomyRuns[0], {
    candidates: [{ unitId: "payments", verdict: "eligible", selected: true, reason: "Current review" }],
    experiment: { assumption: "<script>owner thesis</script>", successCriterion: "Verify evidence", reviewAt: "2026-10-01T00:00:00Z", deliverable: "Local assessment", stopCondition: "No scope expansion", outcome: null },
  });
  for (const unit of overview.portfolio.scorecards) (unit as any).unitId = unit.name.toLowerCase();
  for (const envelope of overview.portfolio.capital.envelopes) (envelope as any).unitId = envelope.name.toLowerCase();
  for (const brief of (overview.portfolio as any).decisionBriefs) brief.unitId = brief.unitName.toLowerCase();
  vm.runInNewContext(["portfolio", "revenue", "evidence", "activity", "system", "ops"].map(name => readFileSync(`public/ops/${name}.js`, "utf8")).join("\n"), {
    document: { getElementById: (id: string) => ids[id], createElement: () => new Node() },
    AbortController, setTimeout, clearTimeout,
    fetch: async (path: string) => { if (fail) throw new Error("fixture failure"); return { ok: true, headers: { get: () => "application/json" }, json: async () => path.endsWith("overview") ? overview : proposals }; },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(content(ids.revenue), /0.030001 USDC/);
  assert.match(content(ids["workspace-boundaries"]), /Financial execution.*Disabled.*No transfers or trading/);
  assert.match(content(ids["work-list"]), /Obtain human review.*Overdue/);
  assert.match(content(ids.proposals), /<img src=x onerror=alert\(1\)>/);
  assert.ok(ids.units.children[0].children.some(node => node.className === "status stopped"));
  assert.match(content(ids["product-performance"]), /<img onerror=fixture>.*4.*1.*25%.*0.02 USDC/);
  for (const expected of ["<script>approved</script>", "Owner", "Completed", "Data"]) assert.ok(content(ids["audit-events"]).includes(expected));
  assert.match(content(ids["artifact-summaries"]), /<script>report<\/script>.*report-v1.*Stored SHA-256.*a{64}/);
  assert.ok(!content(ids["artifact-summaries"]).includes("private-path"));
  assert.ok(!content(ids["artifact-summaries"]).includes("private-metadata"));
  assert.match(content(ids["build-notes"]), /<script>fixture<\/script>.*Reviewable release.*Workspace/);
  assert.match(content(ids["capital-books"]), /99 USDC/);
  assert.match(content(ids["revenue-concentration"]), /100% from Seller.*Concentrated/);
  assert.match(content(ids["revenue-opportunity-mode"]), /Daily scan disabled/);
  assert.match(content(ids["revenue-opportunity-summary"]), /2026-09-20.*2 unit opportunities.*Demand not verified/);
  assert.match(content(ids["revenue-legacy-v1"]), /8 runs.*24 opportunities.*read-only/);
  assert.match(content(ids["revenue-opportunity-cards"]), /Market intelligence.*<script>no execution<\/script>.*External receipt required.*Confirm buyer/);
  assert.match(content(ids["capital-envelopes"]), /Planning envelope.*1 \/ 35 USDC.*2.85% used/);
  assert.match(content(ids["capital-doctrine"]), /Proof before scale.*Use paid evidence/);
  assert.match(content(ids["portfolio-scorecards"]), /Payments.*Compound.*Recorded earnings exist.*1 earnings/);
  assert.match(content(ids["portfolio-scorecards"]), /Scheduled review.*2026 Q3.*Increase attention.*Three paid customers/);
  assert.match(content(ids["portfolio-scorecards"]), /Thesis: Small APIs can win/);
  assert.doesNotMatch(content(ids["portfolio-scorecards"]), /No paid report/);
  assert.match(content(ids["governance-debt-counts"]), /Overdue outcomes.*1.*Reviews due.*0.*Follow-ups.*1.*Unreviewed units.*0/);
  assert.match(content(ids["governance-debt-items"]), /Payments.*Close overdue milestone.*49 days overdue.*Data.*Record a fresh review/);
  assert.match(content(ids["decision-briefs"]), /Decision brief.*Investigate.*Check paid proof.*Since 2026 Q3 review.*One recorded earning.*Repeatability unproven.*Continue/);
  assert.match(content(ids["autonomy-runs"]), /Payments.*Autonomy assessment.*Completed.*Synthetic decision.*Spot shadow.*Insufficient data.*Quote unavailable/);
  assert.match(content(ids["autonomy-runs"]), /Local experiment brief.*<script>owner thesis<\/script>.*Verify evidence.*Unresolved.*Candidate decisions.*Selected/);
  assert.match(content(ids["research-agent-runs"]), /Completed.*local-research-v3.*Model not used.*13 public read requests · 0 target requests/);
  assert.match(content(ids["research-agent-runs"]), /Policy verdict · Allow local research.*Selected local actions · Crypto reference, Base token profile, Exact Pump.fun mint profile, Local source review/);
  assert.match(content(ids["research-agent-runs"]), /Policy verdict · Skip.*Selected local actions · None/);
  assert.match(content(ids["research-agent-runs"]), /Crypto Intelligence.*Observed.*0s at collection.*3 \/ 0 \/ 0.*Artifact receipt.*Crypto reference brief.*bbbbbbbbbbbb/);
  assert.match(content(ids["research-agent-runs"]), /Base Token Profile.*8 \/ 0 \/ 0.*Exact-address, read-only Base token metadata.*Artifact receipt.*Base token profile/);
  assert.match(content(ids["research-agent-runs"]), /Pump.fun Mint Profile.*9 \/ 0 \/ 0.*Owner-supplied exact Solana mint.*Artifact receipt.*Pump fun mint profile/);
  assert.match(content(ids["research-agent-runs"]), /Authorized Security.*42 \/ 0 \/ 2.*Local TypeScript source heuristics/);
  assert.doesNotMatch(content(ids["research-agent-runs"]), /private-run-key|private-run-id|private-source-id|private-artifact-id|secret\.json|private artifact contents|private source snippet|\/Users\/m\/Desktop|Beyond lane limit|not-rendered-lane|publish_live|untrusted_action/);
  assert.doesNotMatch(readFileSync("public/ops/ops.js", "utf8"), /innerHTML|outerHTML/);
  assert.ok(!content(ids.proposals).includes("ApproveReject"));
  (overview as any).researchAgentRuns = [];
  await ids.refresh.handlers.click();
  assert.match(content(ids["research-agent-runs"]), /No local research runs recorded.*npm run research -- once.*read-only.*cannot be started remotely/);
  (overview as any).researchAgentRuns = populatedResearchAgentRuns;
  await ids.refresh.handlers.click();
  assert.match(content(ids["research-agent-runs"]), /Completed.*local-research-v1/);
  fail = true;
  await ids.refresh.handlers.click();
  assert.equal(ids.mode.textContent, "Disconnected");
  assert.match(content(ids["work-list"]), /Unavailable/);
  assert.ok(!content(ids.revenue).includes("0.030001"));
  assert.match(content(ids["product-performance"]), /Unavailable/);
  assert.match(content(ids["revenue-opportunity-cards"]), /Unavailable/);
  assert.match(content(ids["audit-events"]), /Unavailable/);
  assert.match(content(ids["artifact-summaries"]), /Unavailable/);
  assert.match(content(ids["build-notes"]), /Unavailable/);
  assert.match(content(ids["workspace-boundaries"]), /Unavailable/);
  assert.match(content(ids["portfolio-scorecards"]), /Unavailable/);
  assert.match(content(ids["governance-debt-items"]), /Unavailable/);
  assert.match(content(ids["decision-briefs"]), /Unavailable/);
  assert.match(content(ids["autonomy-runs"]), /Unavailable/);
  assert.match(content(ids["research-agent-runs"]), /Unavailable/);
  assert.equal(ids.refresh.disabled, false);
});

test("operator workspace puts research agent alongside crypto and authorized security and keeps legacy views in the archive", () => {
  const html = readFileSync("public/ops/index.html", "utf8");
  const source = readFileSync("public/ops/ops.js", "utf8");
  for (const view of ["overview", "crypto", "security", "research-agent", "archive"]) assert.match(html, new RegExp('data-view-target="' + view + '"'));
  for (const view of ["overview", "crypto", "security", "research-agent", "archive", "portfolio", "revenue", "work", "activity", "evidence", "system"]) assert.match(html, new RegExp('data-view="' + view + '"'));
  for (const legacy of ["portfolio", "revenue", "work", "activity", "evidence", "system"]) assert.match(html, new RegExp('href="#' + legacy + '"'));
  assert.match(html, /The deterministic current scan covers Crypto Intelligence and Authorized Security/);
  assert.match(html, /V1 multi-unit records remain separate and read-only/);
  assert.match(html, /Earlier concepts are out of the active focus, not erased/);
  assert.match(html, /owner-started local one-shot/);
  assert.match(html, /read-only; it has no Run control or mutation endpoint/);
  assert.match(html, /owner-supplied exact Base token address, bounded read-only Base JSON-RPC POSTs/);
  assert.match(html, /one exact Pump.fun mint it may make a single finalized Solana account-batch JSON-RPC read/);
  assert.match(html, /Pump lane fetches no metadata or market API data/);
  assert.doesNotMatch(html.match(/data-view="research-agent"[\s\S]*?<\/div>\n<div class="view" data-view="archive"/)?.[0] ?? "", /type="button"|<button|data-action=/);
  assert.match(source, /selectView/);
  assert.match(source, /archiveViews/);
  assert.doesNotMatch(source, /history\.replaceState/);
});

test("workspace resolves old bookmarks and follows browser hash navigation", () => {
  const views = ["overview", "crypto", "security", "research-agent", "archive", "portfolio", "revenue", "work", "activity", "evidence", "system"];
  const panels = views.map(view => ({ dataset: { view }, hidden: false }));
  const links = ["overview", "crypto", "security", "research-agent", "archive"].map(view => ({ dataset: { viewTarget: view }, active: false, current: "", classList: { toggle(_name: string, _active: boolean) {} }, setAttribute(_name: string, value: string) { this.current = value; } }));
  const title = new Node();
  const location = { hash: "#governance" };
  const handlers: Record<string, () => void> = {};
  vm.runInNewContext(readFileSync("public/ops/ops.js", "utf8"), {
    document: { getElementById: (id: string) => id === "view-title" ? title : null, querySelectorAll: (selector: string) => selector === "[data-view]" ? panels : links },
    window: { addEventListener: (event: string, handler: () => void) => { handlers[event] = handler; }, scrollTo() {} },
    location, AbortController, setTimeout: () => 0, clearTimeout() {}, fetch: () => new Promise(() => {}),
  });
  const selected = () => panels.filter(panel => !panel.hidden).map(panel => panel.dataset.view);
  assert.deepEqual(selected(), ["activity"]);
  assert.equal(title.textContent, "Activity · Archive");
  for (const hash of ["#work", "#portfolio", "#revenue", "#work"]) {
    location.hash = hash; handlers.hashchange();
    assert.deepEqual(selected(), [hash.slice(1)]);
    assert.equal(links.find(link => link.dataset.viewTarget === (hash === "#work" || hash === "#portfolio" || hash === "#revenue" ? "archive" : hash.slice(1)))?.current, "page");
  }
  for (const hash of ["#crypto", "#security", "#research-agent", "#archive"]) {
    location.hash = hash; handlers.hashchange();
    assert.deepEqual(selected(), [hash.slice(1)]);
    assert.equal(links.find(link => link.dataset.viewTarget === hash.slice(1))?.current, "page");
  }
  location.hash = "#workspace"; handlers.hashchange();
  assert.deepEqual(selected(), ["archive"]);
  location.hash = "#portfolio/unit/data"; handlers.hashchange();
  assert.deepEqual(selected(), ["portfolio"]);
  location.hash = "#work/job/record%2F1"; handlers.hashchange();
  assert.deepEqual(selected(), ["work"]);
  location.hash = "#unknown"; handlers.hashchange();
  assert.deepEqual(selected(), ["overview"]);
});
