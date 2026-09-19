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
  const ids = Object.fromEntries(["revenue", "workflow-values", "product-performance", "product-sort"].map(id => [id, new Node()]));
  const context = vm.createContext({}); vm.runInContext(readFileSync("public/ops/revenue.js", "utf8"), context);
  const api = (context as any).BHRevenue;
  const controller = api.create({ byId: (id: string) => ids[id], element: (_tag: string, _cls: string, value = "") => Object.assign(new Node(), { textContent: String(value) }), human: (v: unknown) => String(v), amount: (v: unknown) => String(v), percent: (v: unknown) => `${v}%` });
  return { ids, api, controller };
}
const product = (route: string, calls: number, money = "0.000001") => ({ route, productName: route, calls, successes: calls, completionPct: 100, price: "$0.01", meteredValueUsdc: money });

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
