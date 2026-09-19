import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; value = "all"; hidden = false; dataset: Record<string, string> = {}; current = "";
  handlers: Record<string, () => void> = {};
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  addEventListener(event: string, handler: () => void) { this.handlers[event] = handler; }
  setAttribute(_name: string, value: string) { this.current = value; }
}
function setup() {
  const ids = Object.fromEntries(["work-list", "proposals", "approved", "work-state-filter", "work-unit-filter", "work-filter-summary", "work-filter-message", "work-jobs-count", "work-pending-count", "work-approved-count"].map(id => [id, new Node()]));
  const make = (id: string, queue: string, state: string, unit: string) => ids[id] = Object.assign(new Node(), { dataset: { workQueue: queue, workState: state, workUnit: unit } });
  ids["work-list"].children = [make("job-a", "jobs", "review", "freelance"), make("job-b", "jobs", "lead", "freelance")];
  ids.proposals.children = [make("proposal-a", "pending", "pending_approval", "data"), make("proposal-b", "pending", "expired", "growth")];
  ids.approved.children = [make("proposal-c", "approved", "approved", "data")];
  const panels = ["jobs", "pending", "approved"].map(queue => Object.assign(new Node(), { dataset: { workPanel: queue } }));
  const tabs = ["jobs", "pending", "approved"].map(queue => Object.assign(new Node(), { dataset: { workTab: queue } }));
  const location = { hash: "#work/jobs" };
  const context = vm.createContext({ document: { querySelectorAll: (s: string) => s === "[data-work-panel]" ? panels : tabs }, location, history: { replaceState(_a: unknown, _b: unknown, hash: string) { location.hash = hash; } } });
  vm.runInContext(readFileSync("public/ops/work.js", "utf8"), context);
  const control = (context as any).BHWork.create({ byId: (id: string) => ids[id], human: (s: string) => s, element: (_tag: string, _cls: string, value: string) => Object.assign(new Node(), { textContent: value }) });
  control.setAvailable("overview", true, { totalOpen: 35, loaded: 2 }); control.setAvailable("proposals", true); control.syncHash();
  return { ids, control, panels, location };
}

test("Work queues show honest loaded totals and filters apply only to their selected queue", () => {
  const { ids, control, panels, location } = setup();
  assert.match(ids["work-filter-summary"].textContent, /2 of 2 loaded records · 35 open jobs/);
  ids["work-state-filter"].value = "review"; ids["work-state-filter"].handlers.change();
  assert.equal(ids["job-b"].hidden, true);
  location.hash = "#work/pending"; control.syncHash();
  assert.equal(panels.find(p => p.dataset.workPanel === "pending")?.hidden, false);
  assert.equal(ids["work-state-filter"].value, "all");
  ids["work-unit-filter"].value = "data"; ids["work-unit-filter"].handlers.change();
  assert.equal(ids["proposal-b"].hidden, true);
  ids["work-state-filter"].value = "expired"; ids["work-state-filter"].handlers.change();
  assert.match(ids["work-filter-message"].textContent, /No records match/);
});

test("record links reveal the correct queue and clear incompatible filters", () => {
  const { ids, control, panels, location } = setup();
  location.hash = "#work/proposal/c"; control.syncHash();
  assert.equal(panels.find(p => p.dataset.workPanel === "approved")?.hidden, false);
  assert.match(ids["work-filter-message"].textContent, /linked record/);
  location.hash = "#work/job/a"; control.syncHash();
  assert.equal(panels.find(p => p.dataset.workPanel === "jobs")?.hidden, false);
  location.hash = "#work/proposal/missing"; control.syncHash();
  assert.match(ids["work-filter-message"].textContent, /not in the loaded queues/);
});

test("unavailable queue stays unavailable when switching tabs or filters", () => {
  const { ids, control, location } = setup();
  control.setAvailable("proposals", false);
  ids.proposals.replaceChildren(); ids.approved.replaceChildren();
  location.hash = "#work/pending"; control.syncHash();
  assert.match(ids["work-filter-summary"].textContent, /unavailable/);
  assert.equal(ids["work-pending-count"].textContent, "(unavailable)");
  location.hash = "#work/jobs"; control.syncHash();
  assert.match(ids["work-filter-summary"].textContent, /35 open jobs/);
});
