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

test("splash mark is prominent and heading tracking is balanced independently of cursor", () => {
  const css = readFileSync("public/home.css", "utf8");
  assert.match(css, /\.mark\{[^}]*width:128px;height:128px/);
  assert.match(css, /\.mark\{[^}]*width:96px;height:96px/);
  assert.match(css, /h1\{[^}]*padding-right:\.065em/);
  assert.doesNotMatch(css, /padding-left:/);
  assert.match(css, /\.cursor\{position:absolute/);
});
