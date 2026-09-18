import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("public splash page works without JavaScript and keeps owner access", () => {
  const html = readFileSync("public/index.html", "utf8");
  const css = readFileSync("public/home.css", "utf8");
  assert.match(html, /<main id="main"/);
  assert.match(html, /<title>Being Human<\/title>/);
  assert.match(html, /href="\/login">Owner sign in/);
  assert.doesNotMatch(html, /<script|Holdings|service-row|id="work"|id="services"/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
});
