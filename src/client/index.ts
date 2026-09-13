const examples: Record<string, { description: string; href: string }> = {
  "/api/summarize": { description: "Summarize any public page into key points", href: "/api/summarize?url=https://example.com" },
  "/api/github-stats": { description: "Health check for any GitHub repo", href: "/api/github-stats?repo=coinbase/x402" },
  "/api/signal-pack": { description: "Crypto momentum snapshot, no hype", href: "/api/signal-pack?assets=bitcoin,ethereum,solana" },
  "/api/readme-audit": { description: "README quality score + gaps", href: "/api/readme-audit?repo=coinbase/x402" },
  "/api/summarize-batch": { description: "Summarize up to 10 URLs at once", href: "/api/summarize-batch" },
  "/api/arb-scan": { description: "Cross-venue spread scan (paper signals)", href: "/api/arb-scan?tokens=bitcoin,ethereum&size=5" },
  "/api/treasury-quote": { description: "Live Aave yield quote for your USDC", href: "/api/treasury-quote?amount=100" },
};

function routePath(route: string): string | undefined {
  const match = /^(?:GET|POST) (\/api\/[A-Za-z0-9/_-]+)$/.exec(route);
  return match?.[1];
}

function safeSameOriginHref(candidate: string): string | undefined {
  try {
    const url = new URL(candidate, window.location.origin);
    if (url.origin !== window.location.origin || !/^\/api\/[A-Za-z0-9/_-]+$/.test(url.pathname)) return undefined;
    if (url.username || url.password || url.hash) return undefined;
    return `${url.pathname}${url.search}`;
  } catch {
    return undefined;
  }
}

function addCard(container: HTMLElement, route: string, price: unknown): void {
  const path = routePath(route);
  if (!path) return;
  const meta = examples[path];
  if (!meta) return;
  const href = safeSameOriginHref(meta.href);
  if (!href) return;

  const card = document.createElement("div");
  card.className = "card";
  const copy = document.createElement("div");
  const code = document.createElement("code");
  code.textContent = meta.description;
  copy.append(code, document.createElement("br"));
  const hint = document.createElement("span");
  hint.style.color = "var(--mut)";
  hint.style.fontSize = "14px";
  hint.textContent = route;
  const amount = document.createElement("span");
  amount.className = "price";
  amount.textContent = String(price);
  copy.append(hint, document.createTextNode(" "), amount);
  const link = document.createElement("a");
  link.className = "btn";
  link.href = href;
  link.textContent = "Try it →";
  card.append(copy, link);
  container.append(card);
}

fetch("/pricing")
  .then((response) => response.json() as Promise<{ prices?: Record<string, unknown>; networks?: unknown[] }>)
  .then((pricing) => {
    const cards = document.getElementById("cards");
    if (cards) {
      for (const [route, price] of Object.entries(pricing.prices ?? {})) addCard(cards, route, price);
    }
    const networks = document.getElementById("n");
    if (networks) networks.textContent = (pricing.networks ?? []).map(String).join(" · ");
  })
  .catch(() => undefined);
fetch("/stats")
  .then((response) => response.json())
  .then((stats) => {
    const output = document.getElementById("s");
    if (output) output.textContent = JSON.stringify(stats, null, 2);
  })
  .catch(() => undefined);
