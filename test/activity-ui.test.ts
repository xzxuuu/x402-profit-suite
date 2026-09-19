import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; value = ""; hidden = false;
  attributes: Record<string, string> = {};
  handlers: Record<string, () => void> = {};
  constructor(public tag = "div") {}
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  addEventListener(event: string, handler: () => void) { this.handlers[event] = handler; }
}
const text = (node: Node): string => node.textContent + node.children.map(text).join(" ");
const nodes = (node: Node, tag: string): Node[] => [...(node.tag === tag ? [node] : []), ...node.children.flatMap(child => nodes(child, tag))];
function setup() {
  const ids = Object.fromEntries(["audit-events", "autonomy-runs", "activity-audit-panel", "activity-runs-panel", "activity-audit-tab", "activity-runs-tab"].map(id => [id, new Node()]));
  const location = {hash: "#activity/audit"}, context = vm.createContext({location});
  vm.runInContext(readFileSync("public/ops/activity.js", "utf8"), context);
  const controller = (context as any).BHActivity.create({byId: (id: string) => ids[id], element: (tag: string, _cls: string, value = "") => Object.assign(new Node(tag), {textContent: String(value)}), human: String});
  return {ids, location, controller};
}
const event = (unitId: string) => ({unitId, action: "review", outcome: "completed", actor: "owner", createdAt: "2026-09-19T12:00:00Z"});
test("Activity bookmarks and legacy alias select one panel and preserve independent unit filters", () => {
  const {ids, location, controller} = setup();
  controller.update({recentEvents: [event("data"), event("growth")], autonomyRuns: []});
  const select = nodes(ids["audit-events"], "select")[0]; select.value = "data"; select.handlers.change();
  assert.equal(nodes(ids["audit-events"], "details").length, 1);
  assert.match(text(ids["audit-events"]), /1 of 2.*latest 20/);
  location.hash = "#activity/runs"; controller.syncHash();
  assert.equal(ids["activity-audit-panel"].hidden, true); assert.equal(ids["activity-runs-panel"].hidden, false);
  assert.equal(ids["activity-runs-tab"].attributes["aria-current"], "page");
  assert.match(text(ids["autonomy-runs"]), /latest 10/);
  location.hash = "#governance"; controller.syncHash();
  assert.equal(ids["activity-audit-panel"].hidden, false);
  assert.equal(nodes(ids["audit-events"], "select")[0].value, "data");
});
test("shadow lanes expose distinct verdicts, full timestamps, hypothetical size, costs and gates", () => {
  const {ids, controller} = setup();
  controller.update({autonomyRuns: [{unitId: "data", status: "completed", action: "assessment", verdict: "eligible", startedAt: "2026-09-19T12:00:00Z", completedAt: null, reason: "fixture", shadow: [
    {lane: "spot", verdict: "insufficient_data", reason: "quote missing", proposedSizeUsdc: "5.000000", source: "paper source", quotedAt: null, ageSeconds: null, costs: "fees unverified", gates: ["no signing"]},
    {lane: "yield", verdict: "ineligible", reason: "funding gate", proposedSizeUsdc: "5.000000", source: "rate observation", quotedAt: "2026-09-19T11:59:30Z", ageSeconds: 30, costs: "gas unpriced", gates: ["funding required"]},
  ]}]});
  const rendered = text(ids["autonomy-runs"]);
  assert.match(rendered, /website shadow: Not recorded/);
  assert.match(rendered, /spot shadow: insufficient_data/);
  assert.match(rendered, /yield shadow: ineligible/);
  for (const expected of ["2026-09-19 12:00:00 UTC", "Completed Not recorded", "5.000000 USDC", "paper source", "Unavailable", "30s (not current age)", "fees unverified", "no signing", "funding required"]) assert.ok(rendered.includes(expected), expected);
  assert.equal(nodes(ids["autonomy-runs"], "button").length, 0);
});
test("failed runs omit raw failure reasons and unavailable Activity stays cleared after navigation and filters", () => {
  const {ids, location, controller} = setup();
  controller.update({autonomyRuns: [{status: "failed", reason: "private stack path"}]});
  assert.doesNotMatch(text(ids["autonomy-runs"]), /private stack path/);
  assert.match(text(ids["autonomy-runs"]), /inspect its audit record on the owner machine/);
  const select = nodes(ids["autonomy-runs"], "select")[0];
  controller.clear("Sign in required"); location.hash = "#activity/runs"; controller.syncHash(); select.handlers.change();
  assert.equal(text(ids["autonomy-runs"]), "Sign in required");
  assert.equal(text(ids["audit-events"]), "Sign in required");
});

test("unit deep links never substitute another unit when the bounded history has no match", () => {
  const {ids, location, controller} = setup();
  location.hash = "#activity/audit/unit/treasury";
  controller.update({recentEvents: [event("data")]});
  assert.equal(nodes(ids["audit-events"], "details").length, 0);
  assert.equal(nodes(ids["audit-events"], "select")[0].value, "treasury");
  assert.match(text(ids["audit-events"]), /No records match this unit/);
  location.hash = "#activity/audit/unit/data"; controller.syncHash();
  assert.equal(nodes(ids["audit-events"], "details").length, 1);
  controller.clear("Sign in required"); controller.syncHash();
  assert.equal(text(ids["audit-events"]), "Sign in required");
});
