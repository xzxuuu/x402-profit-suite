import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
class Node {
  children: Node[] = []; textContent = "";
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
}
const text = (node: Node): string => node.textContent + node.children.map(text).join(" ");
function setup() {
  const ids = Object.fromEntries(["system-connection", "workspace-boundaries", "build-notes"].map(id => [id, new Node()]));
  const context = vm.createContext({}); vm.runInContext(readFileSync("public/ops/system.js", "utf8"), context);
  const controller = (context as any).BHSystem.create({byId: (id: string) => ids[id], element: (_tag: string, _cls: string, value = "") => Object.assign(new Node(), {textContent: String(value)}), human: String, day: String});
  return {ids, controller};
}
test("System distinguishes loaded, partial, refreshing and signed-out status without claiming health", () => {
  const {ids, controller} = setup();
  controller.connection("settled", {}, {}, true);
  assert.match(text(ids["system-connection"]), /actions disabled/);
  assert.doesNotMatch(text(ids["system-connection"]), /Local decisions enabled/);
  const receipts = {overview: {at: "2026-09-19T12:00:00Z"}, proposals: {at: "2026-09-19T11:59:00Z"}};
  controller.connection("settled", receipts, {overview: {}, proposals: {}}, false);
  assert.match(text(ids["system-connection"]), /Read-only workspace/);
  assert.match(text(ids["system-connection"]), /2026-09-19 12:00:00 UTC/);
  assert.match(text(ids["system-connection"]), /not evidence verification, service health, or quote freshness/);
  controller.connection("settled", receipts, {overview: {}, proposals: {error: "private-error"}}, true);
  assert.match(text(ids["system-connection"]), /actions disabled/);
  assert.match(text(ids["system-connection"]), /Proposals\s*Unavailable/);
  assert.doesNotMatch(text(ids["system-connection"]), /private-error|Local decisions enabled/);
  controller.connection("refreshing", receipts);
  assert.match(text(ids["system-connection"]), /Refreshing · actions disabled/);
  controller.connection("signed-out", receipts);
  assert.match(text(ids["system-connection"]), /Sign-in required/);
  assert.doesNotMatch(text(ids["system-connection"]), /2026-09-19/);
});
test("local System mode requires both datasets and renders boundary and release data textually", () => {
  const {ids, controller} = setup();
  controller.connection("settled", {}, {overview: {}, proposals: {}}, true);
  assert.match(text(ids["system-connection"]), /Local decisions enabled/);
  controller.update({workspaceBoundaries: [{label: "Financial execution", state: "Disabled", detail: "No signing", tone: "guarded"}], buildNotes: [{title: "<script>fixture</script>", shippedAt: "2026-09-19", commit: "97b317f", summary: "Recorded release", areas: ["workspace"]}]});
  assert.match(text(ids["workspace-boundaries"]), /Financial execution\s*Disabled\s*No signing/);
  assert.match(text(ids["build-notes"]), /<script>fixture<\/script>.*97b317f.*Recorded release/);
  controller.update({});
  assert.match(text(ids["build-notes"]), /No shipped increments/);
});
