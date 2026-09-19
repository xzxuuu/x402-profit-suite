import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

class Node {
  children: Node[] = []; textContent = ""; value = ""; disabled = false;
  handlers: Record<string, () => any> = {};
  constructor(public tag = "div") {}
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  setAttribute() {}
  addEventListener(event: string, handler: () => any) { this.handlers[event] = handler; }
}
const text = (node: Node): string => node.textContent + node.children.map(text).join(" ");
const nodes = (node: Node, tag: string): Node[] => [...(node.tag === tag ? [node] : []), ...node.children.flatMap(child => nodes(child, tag))];
function setup(copy: (value: string) => Promise<void> = async () => {}) {
  const target = new Node(), location = {hash: "#evidence"}, context = vm.createContext({location, history: {replaceState: (_a: unknown, _b: unknown, hash: string) => {location.hash = hash;}}});
  vm.runInContext(readFileSync("public/ops/evidence.js", "utf8"), context);
  const controller = (context as any).BHEvidence.create({ byId: () => target, element: (tag: string, _cls: string, value = "") => Object.assign(new Node(tag), {textContent: String(value)}), human: String, date: String, copy });
  return { target, controller, location };
}
const record = (unitId: string, kind: string, retention = "active") => ({unitId, kind, retention, sha256: "a".repeat(64), schemaVersion: "1", createdAt: "2026-09-19T01:00:00Z"});

test("evidence filters compose within loaded records and distinguish no matches from no records", () => {
  const {target, controller} = setup();
  controller.update([record("one", "report"), record("two", "quote", "expired")]);
  const unit = nodes(target, "select")[0]; unit.value = "one"; unit.handlers.change();
  assert.equal(nodes(target, "details").length, 1);
  const kind = nodes(target, "select")[1]; kind.value = "quote"; kind.handlers.change();
  assert.match(text(target), /No evidence matches.*latest 20/);
  controller.update([]); assert.match(text(target), /No artifact evidence has been recorded/);
});

test("hash inspection copies exactly the stored identity and reports failure without leaking errors", async () => {
  let copied = "";
  const {target, controller} = setup(async value => { copied = value; });
  controller.update([record("one", "report")]);
  await nodes(target, "button")[0].handlers.click();
  assert.equal(copied, "a".repeat(64)); assert.match(text(target), /Stored hash copied/);
  assert.match(text(target), /not a fresh verification/);
  const failed = setup(async () => { throw new Error("private path"); });
  failed.controller.update([record("one", "report")]);
  await nodes(failed.target, "button")[0].handlers.click();
  assert.match(text(failed.target), /Could not copy/); assert.doesNotMatch(text(failed.target), /private path/);
});

test("authentication clearing prevents retained filters and late copy results restoring records", async () => {
  let finish!: () => void;
  const {target, controller} = setup(() => new Promise<void>(resolve => {finish = resolve;}));
  controller.update([record("one", "report")]);
  const select = nodes(target, "select")[0], pending = nodes(target, "button")[0].handlers.click();
  controller.clear("Sign in required"); select.handlers.change(); finish(); await pending;
  assert.equal(text(target), "Sign in required");
});

test("unit bookmarks preserve absent units and reset conflicting filters without inventing matches", () => {
  const {target, controller, location} = setup();
  location.hash = "#evidence/unit/treasury";
  controller.update([record("data", "report")]);
  assert.equal(nodes(target, "details").length, 0);
  assert.equal(nodes(target, "select")[0].value, "treasury");
  assert.match(text(target), /No evidence matches/);
  location.hash = "#evidence/unit/data"; controller.syncHash();
  assert.equal(nodes(target, "details").length, 1);
  const unit = nodes(target, "select")[0]; unit.value = ""; unit.handlers.change();
  assert.equal(location.hash, "#evidence");
  controller.clear("Sign in required"); controller.syncHash();
  assert.equal(text(target), "Sign in required");
});
