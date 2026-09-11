import "dotenv/config";
import express from "express";
import cors from "cors";
import { ENV, HAS_SELLER_KEYS, NETWORKS, PAY_TO, PORT, PRICES } from "./config.js";
import { loadLedger, summary } from "./ledger.js";
import { IDENTITY } from "./identity.js";
import { summarizeUrl } from "./services/summarize.js";
import { githubStats } from "./services/github-stats.js";
import { signalPack } from "./services/signal-pack.js";
import { readmeAudit } from "./services/readme-audit.js";
import { summarizeBatch } from "./services/summarize-batch.js";
import { arbScan } from "./services/arb-scan.js";
import { beingHumanPaywall } from "./paywall.js";

const app = express();
app.use(cors());
app.use(express.json());

// ---- free routes ----
app.get("/health", (_req, res) => res.json({ ok: true, env: ENV, x402: HAS_SELLER_KEYS ? "armed" : "free-mode", payTo: PAY_TO || "(unset)", needCdpKeys: !HAS_SELLER_KEYS, identity: IDENTITY.name, symbol: IDENTITY.symbol }));
app.get("/identity", (_req, res) => res.json(IDENTITY));
app.get("/pricing", (_req, res) => res.json({ env: ENV, networks: NETWORKS, prices: PRICES }));
app.get("/ledger", (_req, res) => res.json(summary(loadLedger())));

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

async function armX402() {
  if (!HAS_SELLER_KEYS) {
    console.log(`[x402] FREE-MODE payTo=${PAY_TO} — add CDP_API_KEY_ID/SECRET to require payment.`);
    app.get("/api/summarize", handleSummarize);
    app.get("/api/github-stats", handleGithub);
    app.get("/api/signal-pack", handleSignals);
    app.get("/api/readme-audit", handleReadme);
    app.post("/api/summarize-batch", handleBatch);
    app.get("/api/arb-scan", handleArb);
    return;
  }
  const { createX402Server } = await import("@coinbase/cdp-sdk/x402");
  const { paymentMiddlewareFromHTTPServer } = await import("@x402/express");
  const server: any = await createX402Server({
    environment: ENV as "development" | "production",
    payToConfig: { type: "address", evm: PAY_TO },
    routes: {
      "GET /api/summarize": { price: PRICES["GET /api/summarize"], networks: NETWORKS as any, description: "Summarize any public URL" },
      "GET /api/github-stats": { price: PRICES["GET /api/github-stats"], networks: NETWORKS as any, description: "GitHub repo stats" },
      "GET /api/signal-pack": { price: PRICES["GET /api/signal-pack"], networks: NETWORKS as any, description: "Crypto momentum pack (not advice)" },
      "GET /api/readme-audit": { price: PRICES["GET /api/readme-audit"], networks: NETWORKS as any, description: "README quality audit with score" },
      "POST /api/summarize-batch": { price: PRICES["POST /api/summarize-batch"], networks: NETWORKS as any, description: "Summarize up to 10 URLs" },
      "GET /api/arb-scan": { price: PRICES["GET /api/arb-scan"], networks: NETWORKS as any, description: "Paper cross-venue spread scan (no execution)" },
    },
  });
  app.use(paymentMiddlewareFromHTTPServer(server, { appName: "Being Human", testnet: ENV !== "production" }, beingHumanPaywall));
  app.get("/api/summarize", handleSummarize);
  app.get("/api/github-stats", handleGithub);
  app.get("/api/signal-pack", handleSignals);
  app.get("/api/readme-audit", handleReadme);
  app.post("/api/summarize-batch", handleBatch);
  app.get("/api/arb-scan", handleArb);
  console.log(`[x402] ARMED env=${ENV} payTo=${server.payToEvmAddress ?? PAY_TO}`);
}

// TEMP DEBUG (DEBUG_PAYLOG=1): log safe envelope structure, never the signature.
// Registered BEFORE the x402 middleware so it sees the raw retry request.
if (process.env.DEBUG_PAYLOG === "1") {
  app.use((req, _res, next) => {
    const h = (req.headers["payment-signature"] as string) || "";
    if (h && req.path.startsWith("/api/")) {
      try {
        const env: any = JSON.parse(Buffer.from(h, "base64").toString("utf8"));
        const a = env?.payload?.authorization ?? {};
        console.log(
          "[paylog] keys=" + Object.keys(env).join(",") +
          " accScheme=" + env?.accepted?.scheme + " accNet=" + env?.accepted?.network +
          " accAmt=" + env?.accepted?.amount + " accPayTo=" + env?.accepted?.payTo +
          " from=" + a.from + " to=" + a.to + " val=" + a.value +
          " vA=" + a.validAfter + " vB=" + a.validBefore +
          " nonce=" + String(a.nonce).slice(0, 10) + "… siglen=" + String(env?.payload?.signature ?? "").length +
          " x402v=" + env?.x402Version
        );
      } catch {
        console.log("[paylog] bad-header len=" + h.length);
      }
    }
    next();
  });
}

await armX402();
// TEMP DEBUG (DEBUG_PAYLOG=1): log safe envelope structure, never the signature
if (process.env.DEBUG_PAYLOG === "1") {
  console.log("[paylog] enabled");
}
app.listen(PORT, () => console.log(`profit-suite on :${PORT} env=${ENV}`));
