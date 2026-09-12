import "dotenv/config";
import express from "express";
import cors from "cors";
import { ENV, HAS_SELLER_KEYS, NETWORKS, PAY_TO, SOL_PAY_TO, HAS_SOL_PAY_TO, PORT, PRICES } from "./config.js";
import { loadLedger, summary, riskStatus } from "./ledger.js";
import { recordCall, meterSummary } from "./meter.js";
import { IDENTITY } from "./identity.js";
import { summarizeUrl } from "./services/summarize.js";
import { githubStats } from "./services/github-stats.js";
import { signalPack } from "./services/signal-pack.js";
import { readmeAudit } from "./services/readme-audit.js";
import { summarizeBatch } from "./services/summarize-batch.js";
import { arbScan } from "./services/arb-scan.js";
import { treasuryQuote } from "./treasury.js";
import { beingHumanPaywall } from "./paywall.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const app = express();
app.use(cors());
app.use(express.json());
// Landing + explorer (bh.dev-ready static; served free, never paywalled)
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public")));

// ---- free routes ----
app.get("/health", (_req, res) => res.json({ ok: true, env: ENV, networks: NETWORKS, x402: HAS_SELLER_KEYS ? "armed" : "free-mode", payTo: PAY_TO || "(unset)", solPayTo: HAS_SOL_PAY_TO ? SOL_PAY_TO : "(unset)", needCdpKeys: !HAS_SELLER_KEYS, identity: IDENTITY.name, symbol: IDENTITY.symbol }));
app.get("/identity", (_req, res) => res.json(IDENTITY));
app.get("/pricing", (_req, res) => res.json({ env: ENV, networks: NETWORKS, prices: PRICES }));
app.get("/ledger", (_req, res) => res.json(summary(loadLedger())));
app.get("/stats", (_req, res) => res.json(meterSummary()));
app.get("/risk", (_req, res) => res.json(riskStatus()));

// ---- paid handlers (shared by both modes) ----
async function handleSummarize(req: any, res: any) {
  try {
    const url = String(req.query.url ?? "");
    if (!url) return res.status(400).json({ error: "missing ?url=" });
    res.json(await summarizeUrl(url));
  } catch (e: any) {
    res.status(400).json({ error: e.message ?? "summarize failed" });
  }
}
async function handleGithub(req: any, res: any) {
  try {
    const repo = String(req.query.repo ?? "");
    if (!repo) return res.status(400).json({ error: "missing ?repo=owner/name" });
    res.json(await githubStats(repo));
  } catch (e: any) {
    res.status(400).json({ error: e.message ?? "github-stats failed" });
  }
}
async function handleSignals(req: any, res: any) {
  try {
    res.json(await signalPack(String(req.query.assets ?? "bitcoin,ethereum,solana")));
  } catch (e: any) {
    res.status(502).json({ error: e.message ?? "signal-pack failed" });
  }
}
async function handleReadme(req: any, res: any) {
  try {
    const repo = String(req.query.repo ?? "");
    if (!repo) return res.status(400).json({ error: "missing ?repo=owner/name" });
    res.json(await readmeAudit(repo));
  } catch (e: any) {
    res.status(400).json({ error: e.message ?? "readme-audit failed" });
  }
}
async function handleBatch(req: any, res: any) {
  try {
    res.json(await summarizeBatch((req.body as any)?.urls));
  } catch (e: any) {
    res.status(400).json({ error: e.message ?? "summarize-batch failed" });
  }
}
async function handleArb(req: any, res: any) {
  try {
    res.json(await arbScan(String(req.query.tokens ?? "bitcoin,ethereum,solana"), Number(req.query.size ?? 5)));
  } catch (e: any) {
    res.status(502).json({ error: e.message ?? "arb-scan failed" });
  }
}
async function handleTreasury(req: any, res: any) {
  try {
    res.json(await treasuryQuote(Number(req.query.amount ?? 100)));
  } catch (e: any) {
    res.status(502).json({ error: e.message ?? "treasury-quote failed" });
  }
}

async function armX402() {
  if (!HAS_SELLER_KEYS) {
    console.log(`[x402] FREE-MODE payTo=${PAY_TO} — add CDP_API_KEY_ID/SECRET to require payment.`);
    app.get("/api/summarize", handleSummarize);
    app.get("/api/github-stats", handleGithub);
    app.get("/api/signal-pack", handleSignals);
    app.get("/api/readme-audit", handleReadme);
    app.post("/api/summarize-batch", handleBatch);
    app.get("/api/arb-scan", handleArb);
    app.get("/api/treasury-quote", handleTreasury);
    return;
  }
  const { createX402Server } = await import("@coinbase/cdp-sdk/x402");
  const { paymentMiddlewareFromHTTPServer } = await import("@x402/express");
  const server: any = await createX402Server({
    environment: ENV as "development" | "production",
    payToConfig: { type: "address", evm: PAY_TO, ...(HAS_SOL_PAY_TO ? { solana: SOL_PAY_TO } : {}) },
    routes: {
      "GET /api/summarize": { price: PRICES["GET /api/summarize"], networks: NETWORKS as any, description: "Summarize any public URL" },
      "GET /api/github-stats": { price: PRICES["GET /api/github-stats"], networks: NETWORKS as any, description: "GitHub repo stats" },
      "GET /api/signal-pack": { price: PRICES["GET /api/signal-pack"], networks: NETWORKS as any, description: "Crypto momentum pack (not advice)" },
      "GET /api/readme-audit": { price: PRICES["GET /api/readme-audit"], networks: NETWORKS as any, description: "README quality audit with score" },
      "POST /api/summarize-batch": { price: PRICES["POST /api/summarize-batch"], networks: NETWORKS as any, description: "Summarize up to 10 URLs" },
      "GET /api/arb-scan": { price: PRICES["GET /api/arb-scan"], networks: NETWORKS as any, description: "Paper cross-venue spread scan (no execution)" },
      "GET /api/treasury-quote": { price: PRICES["GET /api/treasury-quote"], networks: NETWORKS as any, description: "Aave v3 Base yield quote, Tranche-1 gated (no deposits)" },
    },
  });
  app.use(paymentMiddlewareFromHTTPServer(server, { appName: "Being Human", testnet: ENV !== "production" }, beingHumanPaywall));
  app.get("/api/summarize", handleSummarize);
  app.get("/api/github-stats", handleGithub);
  app.get("/api/signal-pack", handleSignals);
  app.get("/api/readme-audit", handleReadme);
  app.post("/api/summarize-batch", handleBatch);
  app.get("/api/arb-scan", handleArb);
  app.get("/api/treasury-quote", handleTreasury);
  console.log(`[x402] ARMED env=${ENV} payTo=${server.payToEvmAddress ?? PAY_TO}`);
}

// Metering middleware: records every /api/* outcome (402 funnel + 200 serves).
// Registered before the x402 middleware; uses res finish hook. No PII.
const PRICE_BY_PATH: Record<string, number> = Object.fromEntries(
  Object.entries(PRICES).map(([k, v]) => [k.replace(/^(GET|POST) /, ""), Number(String(v).replace("$", ""))])
);
app.use("/api/", (req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    try {
      const route = `${req.method} ${req.path}`;
      recordCall(route, NETWORKS[0] ?? "unknown", PRICE_BY_PATH[`${req.method} ${req.path}`] ?? 0, res.statusCode < 400, Date.now() - start, String(req.query.ref ?? ""));
    } catch {}
  });
  next();
});

await armX402();
app.listen(PORT, () => console.log(`profit-suite on :${PORT} env=${ENV}`));
