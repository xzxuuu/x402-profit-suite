"use strict";
(() => {
  // src/client/index.ts
  var examples = {
    "/api/summarize": { description: "Summarize any public page into key points", href: "/api/summarize?url=https://example.com" },
    "/api/github-stats": { description: "Health check for any GitHub repo", href: "/api/github-stats?repo=coinbase/x402" },
    "/api/signal-pack": { description: "Crypto momentum snapshot, no hype", href: "/api/signal-pack?assets=bitcoin,ethereum" },
    "/api/readme-audit": { description: "README quality score + gaps", href: "/api/readme-audit?repo=coinbase/x402" },
    "/api/summarize-batch": { description: "Summarize up to 10 URLs at once", href: "/api/summarize-batch" },
    "/api/arb-scan": { description: "Cross-venue spread scan (paper signals)", href: "/api/arb-scan?tokens=bitcoin,ethereum&size=5" },
    "/api/treasury-quote": { description: "Live Aave yield quote for your USDC", href: "/api/treasury-quote?amount=100" }
  };
  function routePath(route) {
    const match = /^(?:GET|POST) (\/api\/[A-Za-z0-9/_-]+)$/.exec(route);
    return match?.[1];
  }
  function safeSameOriginHref(candidate) {
    try {
      const url = new URL(candidate, window.location.origin);
      if (url.origin !== window.location.origin || !/^\/api\/[A-Za-z0-9/_-]+$/.test(url.pathname)) return void 0;
      if (url.username || url.password || url.hash) return void 0;
      return `${url.pathname}${url.search}`;
    } catch {
      return void 0;
    }
  }
  function addCard(container, route, price) {
    const path = routePath(route);
    if (!path) return;
    const meta = examples[path];
    if (!meta) return;
    const href = safeSameOriginHref(meta.href);
    if (!href) return;
    const card = document.createElement("div");
    card.className = "card";
    const head = document.createElement("div");
    head.className = "product-head";
    const description = document.createElement("strong");
    description.textContent = meta.description;
    const hint = document.createElement("span");
    hint.className = "route";
    hint.textContent = route;
    const amount = document.createElement("span");
    amount.className = "price";
    amount.textContent = String(price);
    head.append(description, amount);
    const link = document.createElement("a");
    link.className = "try";
    link.href = href;
    link.textContent = "Open paid endpoint \u2192";
    card.append(head, hint, link);
    container.append(card);
  }
  fetch("/pricing").then((response) => response.json()).then((pricing) => {
    const cards = document.getElementById("cards");
    if (cards) {
      cards.replaceChildren();
      for (const [route, price] of Object.entries(pricing.prices ?? {})) addCard(cards, route, price);
    }
    const networks = document.getElementById("n");
    if (networks) networks.textContent = (pricing.networks ?? []).map(String).join(" \xB7 ");
  }).catch(() => void 0);
  fetch("/stats").then((response) => response.json()).then((stats) => {
    const calls = document.getElementById("calls");
    const metered = document.getElementById("metered");
    const note = document.getElementById("stats-note");
    if (calls) calls.textContent = Number.isSafeInteger(stats.calls) ? Number(stats.calls).toLocaleString() : "\u2014";
    if (metered) metered.textContent = Number.isFinite(Number(stats.revenueUsdc)) ? Number(stats.revenueUsdc).toLocaleString(void 0, { maximumFractionDigits: 6 }) + " USDC" : "\u2014";
    if (note) note.textContent = "Live public meter \xB7 request activity is not a customer or earnings count.";
  }).catch(() => {
    const note = document.getElementById("stats-note");
    if (note) note.textContent = "Public operating signals are temporarily unavailable.";
  });
})();
