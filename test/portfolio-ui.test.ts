import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; className = ""; id = ""; href = ""; value = "all"; style: Record<string, string> = {};
  handlers: Record<string, () => void> = {};
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  addEventListener(event: string, handler: () => void) { this.handlers[event] = handler; }
  setAttribute() {}
}
const content = (node: Node): string => node.textContent + node.children.map(content).join(" ");
function setup(hash = "#portfolio/unit/a") {
  const ids = Object.fromEntries(["unit-list", "unit-list-count", "unit-selection-note", "unit-state-filter", "unit-attention-filter", "portfolio-scorecards", "capital-envelopes", "capital-doctrine", "decision-briefs", "envelope-total"].map(id => [id, new Node()]));
  const location = { hash };
  const context = vm.createContext({ location, history: { replaceState(_a: unknown, _b: unknown, hash: string) { location.hash = hash; } } });
  vm.runInContext(readFileSync("public/ops/portfolio.js", "utf8"), context);
  const controller = (context as any).BHPortfolio.create({
    byId: (id: string) => ids[id],
    element: (_tag: string, cls = "", text = "") => Object.assign(new Node(), { className: cls, textContent: String(text) }),
    text: (node: Node, value: unknown) => { if (node) node.textContent = String(value); },
    human: (value: unknown) => String(value), amount: (value: unknown) => String(value), day: (value: unknown) => String(value), percent: (value: unknown) => String(value) + "%",
  });
  const snapshot = {
    scorecards: [
      { unitId: "a", name: "Alpha", status: "active", role: "core", signal: "compound", rationale: "Recorded proof", evidence: { earnRecords: 2, successfulRequests: 120 }, review: { state: "scheduled", period: "2026-Q3", decision: "continue", thesis: "Alpha thesis", milestone: "Alpha milestone", nextReviewAt: "2026-12-01" } },
      { unitId: "b", name: "Beta", status: "paused", role: "venture", signal: "hold", rationale: "Needs review", evidence: {}, review: null },
    ],
    capital: { totalPlanningEnvelopeUsdc: "100.000000", envelopes: [{ unitId: "a", name: "Alpha", spentUsdc: "1.000001", envelopeUsdc: "35.000000", remainingUsdc: "33.999999", utilizationPct: 2.85 }], doctrine: [] },
    decisionBriefs: [
      { unitId: "a", unitName: "Alpha", prompt: "continue", reason: "Alpha reason", proofFor: ["Two recorded earnings"], proofAgainst: [], missingEvidence: ["More proof"], currentMilestone: null, ownerDecision: "continue" },
      { unitId: "b", unitName: "Beta", prompt: "consider_pausing", reason: "Beta reason", proofFor: [], proofAgainst: [], missingEvidence: [], currentMilestone: null, ownerDecision: null },
    ], reviewObligationUnitIds: [],
  };
  controller.update(snapshot);
  return { ids, location, controller, snapshot };
}

test("selected unit combines its records without mixing another unit's evidence", () => {
  const { ids, location, controller } = setup();
  const links = ids["portfolio-scorecards"].children[0].children.find(node => node.className === "unit-record-links");
  assert.deepEqual(links?.children.map(node => node.href), ["#activity/audit/unit/a", "#activity/runs/unit/a", "#evidence/unit/a"]);
  assert.match(content(ids["portfolio-scorecards"]), /Alpha.*2 earnings.*120 successful requests.*Alpha thesis.*Alpha milestone/);
  assert.doesNotMatch(content(ids["portfolio-scorecards"]), /Beta/);
  assert.match(content(ids["capital-envelopes"]), /1.000001 \/ 35.000000 USDC/);
  assert.match(content(ids["decision-briefs"]), /Alpha reason/);
  location.hash = "#portfolio/unit/b"; controller.syncHash();
  assert.match(content(ids["portfolio-scorecards"]), /Beta.*paused.*Owner review not yet recorded/);
  assert.match(content(ids["capital-envelopes"]), /No unit planning envelopes/);
  assert.match(content(ids["decision-briefs"]), /Beta reason/);
  assert.doesNotMatch(content(ids["decision-briefs"]), /Alpha reason/);
});

test("filters preserve or explicitly reset selection and linked units clear conflicting filters", () => {
  const { ids, location, controller } = setup();
  ids["unit-state-filter"].value = "active"; ids["unit-state-filter"].handlers.change();
  assert.equal(location.hash, "#portfolio/unit/a");
  ids["unit-attention-filter"].value = "attention"; ids["unit-attention-filter"].handlers.change();
  assert.equal(location.hash, "#portfolio");
  assert.match(content(ids["unit-list"]), /No units match/);
  assert.match(content(ids["unit-selection-note"]), /Selection cleared/);
  location.hash = "#portfolio/unit/b"; controller.syncHash();
  assert.equal(ids["unit-state-filter"].value, "all");
  assert.match(content(ids["unit-selection-note"]), /Filters cleared/);
  assert.match(content(ids["portfolio-scorecards"]), /Beta/);
  location.hash = "#portfolio/unit/missing"; controller.syncHash();
  assert.equal(location.hash, "#portfolio/unit/a");
  assert.match(content(ids["unit-selection-note"]), /Linked unit is unavailable/);
});

test("full obligation membership affects counts and unavailable data cannot be restored by navigation", () => {
  const { ids, controller, snapshot, location } = setup();
  controller.update({ ...snapshot, reviewObligationUnitIds: ["a"] });
  assert.match(content(ids["unit-list-count"]), /2 need review overall/);
  controller.clear("Sign in required"); location.hash = "#portfolio/unit/b"; controller.syncHash();
  assert.match(content(ids["portfolio-scorecards"]), /Sign in required/);
  assert.doesNotMatch(content(ids["portfolio-scorecards"]), /Beta/);
  controller.update({ scorecards: [], capital: {}, decisionBriefs: [] });
  assert.match(content(ids["unit-list"]), /No units recorded/);
});
