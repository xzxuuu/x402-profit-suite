import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  dataset: Record<string, string> = {};
  children: Node[] = []; textContent = ""; className = ""; disabled = false; href = "";
  handlers: Record<string, () => Promise<void>> = {};
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.textContent = ""; this.children = nodes; }
  addEventListener(name: string, handler: () => Promise<void>) { this.handlers[name] = handler; }
  get childElementCount() { return this.children.length; }
}
const content = (n: Node): string => n.textContent + n.children.map(content).join(" ");
const overview = { writeMode: false, revenue: { traffic: { requests: 17, successful: 4 } }, revenuePipeline: { enabled: false, schedule: "daily local-only", latestRun: null, opportunities: [], recentRuns: [], accountingSeparation: "not earnings", externalEffects: {} }, attention: { counts: { overdue: 17, reviews: 0, decisions: 0, next: 0 }, items: [], total: 17 } };
const json = (value: unknown, status = 200, type = "application/json") => ({ status, ok: status === 200, headers: { get: () => type }, json: async () => value });
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(fetcher: (path: string) => Promise<unknown>) {
  const ids = Object.fromEntries(["summary", "mode", "sync", "system-connection", "refresh", "proposals", "approved", "envelope-total", "governance-debt-total"].map(id => [id, new Node()]));
  const timers = new Map<number, () => void>(); let sequence = 0;
  const descendants = (node: Node): Node[] => [node, ...node.children.flatMap(descendants)];
  const actions = () => Object.values(ids).flatMap(descendants).filter(node => node.className.startsWith("action "));
  vm.runInNewContext(readFileSync("public/ops/system.js", "utf8") + "\n" + readFileSync("public/ops/ops.js", "utf8"), {
    document: { getElementById: (id: string) => ids[id], createElement: () => new Node(), querySelectorAll: () => actions() },
    fetch: fetcher, AbortController,
    setTimeout: (fn: () => void) => { timers.set(++sequence, fn); return sequence; },
    clearTimeout: (id: number) => timers.delete(id),
  });
  return { ids, timers, actions, refresh: () => ids.refresh.handlers.click() };
}

test("partial failure preserves fresh company data; retry recovers and records receipt times", async () => {
  let fail = true;
  const h = harness(async path => { if (fail && path.endsWith("proposals")) throw Error("Connection unavailable"); return json(path.endsWith("overview") ? overview : []); });
  await tick();
  assert.match(content(h.ids.summary), /17/);
  assert.match(content(h.ids.proposals), /Unavailable/);
  assert.match(content(h.ids.sync), /Company data: received .*Proposals: unavailable \(not loaded\)/);
  assert.equal(h.ids.mode.textContent, "Partial data · actions disabled");
  assert.match(content(h.ids["system-connection"]), /Partial or unavailable data · actions disabled/);
  fail = false; await h.refresh();
  assert.match(content(h.ids.proposals), /No proposals/);
  assert.match(content(h.ids.sync), /Proposals: received/);
  assert.equal(h.ids.mode.textContent, "Read-only workspace");
  assert.match(content(h.ids["system-connection"]), /Read-only workspace/);
  assert.equal(h.timers.size, 0);
});

test("authentication loss clears both datasets immediately and late success cannot restore them", async () => {
  let failAuth = false;
  let resolveOverview: (value: unknown) => void = () => {};
  const h = harness(async path => {
    if (!failAuth) return json(path.endsWith("overview") ? overview : []);
    if (path.endsWith("proposals")) return json({}, 403);
    return new Promise(resolve => { resolveOverview = resolve; });
  });
  await tick(); failAuth = true;
  const pending = h.refresh(); await tick();
  assert.equal(h.ids.mode.textContent, "Sign-in required");
  assert.doesNotMatch(content(h.ids.summary), /17/);
  assert.equal(h.ids.sync.children[1].href, "/login");
  assert.match(content(h.ids["system-connection"]), /Sign-in required/);
  assert.doesNotMatch(content(h.ids["system-connection"]), /Last received/);
  resolveOverview(json(overview)); await pending;
  assert.equal(h.ids.mode.textContent, "Sign-in required");
  assert.doesNotMatch(content(h.ids.summary), /17/);
  assert.match(content(h.ids["system-connection"]), /Sign-in required/);
});

test("timeout is bounded, repeat refresh is ignored, and timed-out results cannot replace a retry", async () => {
  let calls = 0; let stalled = true; const late: Array<(value: unknown) => void> = [];
  const h = harness(async path => { calls++; return stalled ? new Promise(resolve => late.push(resolve)) : json(path.endsWith("overview") ? overview : []); });
  await h.refresh(); assert.equal(calls, 2);
  for (const fn of [...h.timers.values()]) fn();
  await tick(); assert.equal(h.ids.refresh.disabled, false);
  assert.match(content(h.ids.summary), /Request timed out/);
  stalled = false; await h.refresh();
  for (const resolve of late) resolve(json({ writeMode: true, revenue: { traffic: { requests: 999 } } }));
  await tick(); assert.match(content(h.ids.summary), /17/); assert.doesNotMatch(content(h.ids.summary), /999/);
  assert.equal(h.ids.mode.textContent, "Read-only workspace");
});

test("invalid JSON shape, HTML and malformed JSON do not render as valid empty data", async () => {
  for (const response of [json({}), json("<html>Sign in</html>", 200, "text/html"), { ...json({}), json: async () => { throw Error("bad JSON"); } }]) {
    const h = harness(async path => path.endsWith("overview") ? response : json([]));
    await tick(); assert.match(content(h.ids.summary), /Unavailable/);
    assert.match(content(h.ids.proposals), /No proposals/);
    assert.match(content(h.ids.sync), /Company data: unavailable \(not loaded\)/);
  }
});

test("401 and a followed sign-in redirect both demand authentication", async () => {
  for (const response of [json({}, 401), { ...json({}, 200, "text/html"), redirected: true }]) {
    const h = harness(async () => response); await tick();
    assert.equal(h.ids.mode.textContent, "Sign-in required");
    assert.equal(h.ids.sync.children[1].href, "/login");
  }
});

test("local approval controls disable during refresh and disappear on partial failure", async () => {
  let fail = false;
  const h = harness(async path => {
    if (fail && path.endsWith("overview")) throw Error("Connection unavailable");
    return json(path.endsWith("overview") ? { ...overview, writeMode: true } : [{ status: "pending_approval", unitId: "data", actionType: "create_artifact", riskClass: "low", expiresAt: "2040-01-01T00:00:00Z" }]);
  });
  await tick(); assert.equal(h.actions().length, 2);
  const buttons = h.actions(); fail = true;
  const pending = h.refresh();
  assert.ok(buttons.every(button => button.disabled));
  await pending; assert.equal(h.actions().length, 0);
  assert.match(content(h.ids.proposals), /Data/);
  assert.equal(h.ids.mode.textContent, "Partial data · actions disabled");
});

test("expired or unknown proposal windows cannot expose local approval or execution", async () => {
  for (const expiresAt of ["2020-01-01T00:00:00Z", "invalid"]) {
    const h = harness(async path => json(path.endsWith("overview") ? { ...overview, writeMode: true } : [
      { id: "pending", status: "pending_approval", unitId: "data", actionType: "create_artifact", expiresAt },
      { id: "approved", status: "approved", unitId: "data", actionType: "create_artifact", expiresAt },
    ]));
    await tick();
    assert.deepEqual(h.actions().map(node => node.textContent), ["Reject"]);
    assert.match(content(h.ids.proposals), /Expired|Expiry unknown/);
  }
});
