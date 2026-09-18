import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("public homepage stays brief, usable without JavaScript, and keeps buyer and owner paths", () => {
  const html = readFileSync("public/index.html", "utf8");
  const css = readFileSync("public/home.css", "utf8");
  const client = readFileSync("src/client/index.ts", "utf8");

  assert.match(html, /<main id="main">/);
  assert.match(html, /href="#main">Skip to content/);
  assert.match(html, /href="\/login">Owner sign in/);
  assert.match(html, /href="\/api\/github-stats\?repo=coinbase\/x402"/);
  assert.match(html, /href="\/api\/readme-audit\?repo=coinbase\/x402"/);
  assert.match(html, /href="\/api\/summarize\?url=https:\/\/example\.com"/);
  assert.match(html, /href="\/pricing">All API routes &amp; prices/);
  assert.equal((html.match(/class="service-row"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /id="(?:calls|metered|n|cards|stats-note)"/);
  assert.doesNotMatch(html, /id="proof"|class="portfolio"|class="tenets"/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media\(max-width:640px\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(client, /fetch\("\/pricing"\)/);
  assert.doesNotMatch(client, /fetch\("\/stats"\)|innerHTML/);
});
