import express from "express";
import cors from "cors";
import { ENV, HAS_SELLER_KEYS, NETWORKS, PAY_TO, HAS_SOL_PAY_TO, PORT, PRICES } from "./config.js";
import { loadLedger, summary, riskStatus } from "./ledger.js";
import { recordCall, meterSummary, routeAmount } from "./meter.js";
import { IDENTITY } from "./identity.js";
import { summarizeUrl } from "./services/summarize.js";
import { githubStats } from "./services/github-stats.js";
import { signalPack } from "./services/signal-pack.js";
import { readmeAudit } from "./services/readme-audit.js";
import { summarizeBatch } from "./services/summarize-batch.js";
import { arbScan } from "./services/arb-scan.js";
import { treasuryQuote } from "./treasury.js";
import { beingHumanPaywall } from "./paywall.js";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { fileURLToPath } from "node:url";
import path from "node:path";
import crypto from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { createLimiter } from "./ratelimit.js";
import { assertRuntimeDatabaseReady, getDatabase } from "./kernel/database.js";
import { applyReviewedReceiptBundle } from "./kernel/reviewed-receipts.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { createOpsApp } from "./control/app.js";
import { ensureProductCatalog } from "./kernel/catalog.js";
import { accessVerifier, isPrivateWorkspaceHost, isPrivateWorkspacePath, privateAccessGate } from "./control/private-access.js";
import { startRevenuePipelineScheduler } from "./kernel/revenue-pipeline.js";
const globalLimiter = createLimiter(180, 60_000);
const apiLimiter = createLimiter(60, 60_000);

const app = express();
app.set("trust proxy", 1); // Railway terminates TLS; resource URLs must render https://
// Single-domain layout: public x402 services and owner-only workspace.
const privateConfig = {
  team: process.env.OPS_ACCESS_TEAM ?? "",
  audience: process.env.OPS_ACCESS_AUDIENCE ?? "",
  ownerEmail: process.env.OPS_OWNER_EMAIL ?? "",
};
let verifyPrivateAccess: ReturnType<typeof accessVerifier> | undefined;
try { verifyPrivateAccess = accessVerifier(privateConfig); } catch { /* deny until configured */ }
const privateApp = express();
privateApp.disable("x-powered-by");
privateApp.use(createLimiter(60, 60_000));
privateApp.use(privateAccessGate(verifyPrivateAccess));
privateApp.use(createOpsApp({ remote: true }));
privateApp.use((_req, res) => res.status(404).end());
app.use((req, res, next) => {
  if (isPrivateWorkspaceHost(req.get("host")) && isPrivateWorkspacePath(req.path)) privateApp(req, res, next);
  else next();
});
app.use(cors());
app.use(express.json({ limit: "50kb" }));
// Security headers. Paywall signs money: DENY framing kills clickjacking;
// wallet popups are unaffected (they are separate windows).
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  // The paywall is same-origin today, but the API also advertises CORS. Make
  // the protocol response readable to browser clients on an allowed origin.
  // These headers contain only x402 settlement metadata, never credentials.
  res.setHeader("Access-Control-Expose-Headers", "PAYMENT-RESPONSE, X-PAYMENT-RESPONSE");
  // Browser wallet code is built into same-origin assets; executable scripts
  // have no CDN or inline-script allowance. The payment object is inert JSON.
  // Hosted payment-page network access stays same-origin; wallet RPC requests
  // are mediated by the injected provider rather than page fetches.
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  next();
});
// Access log (untracked JSONL): route, status, ms, request id. No IPs, no payloads.
app.use((req, res, next) => {
  const start = Date.now();
  const id = crypto.randomBytes(4).toString("hex");
  res.setHeader("X-Request-Id", id);
  res.on("finish", () => {
    try {
      mkdirSync("data", { recursive: true });
      const hasPaymentHeader = Boolean(req.get("payment-signature") ?? req.get("x-payment"));
      const hasPaymentRequired = res.getHeader("PAYMENT-REQUIRED") !== undefined;
      const hasPaymentResponse = res.getHeader("PAYMENT-RESPONSE") !== undefined || res.getHeader("X-PAYMENT-RESPONSE") !== undefined;
      const access = { ts: new Date().toISOString(), id, m: req.method, p: req.path, s: res.statusCode, ms: Date.now() - start, ph: hasPaymentHeader, pr: hasPaymentRequired, ps: hasPaymentResponse };
      appendFileSync("data/access.jsonl", JSON.stringify(access) + "\n");
      if (hasPaymentHeader) console.log(`[x402] request id=${id} method=${req.method} path=${req.path} status=${res.statusCode} paymentRequired=${hasPaymentRequired} paymentResponse=${hasPaymentResponse}`);
    } catch {}
  });
  next();
});
app.use(globalLimiter); // global abuse throttle
// Landing + explorer (bh.dev-ready static; served free, never paywalled)
// The operator console is a separate localhost-only process. Keep its static
// files out of the public Express surface even though the Docker image carries
// the shared public directory.
app.use("/ops", (_req, res) => res.status(404).end());
app.get("/login", (_req, res) => res.sendFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "login.html")));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public")));

// ---- free routes ----
app.get("/health", (_req, res) => res.json({ ok: true, env: ENV, uptimeSec: Math.round(process.uptime()), networks: NETWORKS, x402: HAS_SELLER_KEYS ? "armed" : "free-mode", payTo: PAY_TO || "(unset)", solana: "disabled", solPayTo: HAS_SOL_PAY_TO ? "configured-but-disabled" : "(unset)", needCdpKeys: !HAS_SELLER_KEYS, identity: IDENTITY.name, symbol: IDENTITY.symbol }));
app.get("/identity", (_req, res) => res.json(IDENTITY));
app.get("/pricing", (_req, res) => res.json({ env: ENV, networks: NETWORKS, prices: PRICES }));
app.get("/ledger", (_req, res) => res.json(summary(loadLedger())));
app.get("/stats", (_req, res) => res.json(meterSummary(PRICES)));
app.get("/risk", (_req, res) => res.json(riskStatus()));

// ---- paid handlers (shared by both modes) ----
// Client-facing errors are generic; details go to server logs only.
function fail(res: any, code: number, e: any, pub: string) {
  console.error(`[handler] ${pub}:`, safeErrorMessage(e));
  res.status(code).json({ error: pub });
}

function safeProtocolFailureCategory(error: unknown): string {
  const reason = error && typeof error === "object" && ("errorReason" in error || "invalidReason" in error)
    ? (error as { errorReason?: unknown; invalidReason?: unknown }).errorReason ?? (error as { invalidReason?: unknown }).invalidReason
    : undefined;
  const text = typeof reason === "string" ? reason : String(error instanceof Error ? error.message : error);
  const protocolCode = text.match(/\b(?:invalid|settle|transaction|insufficient|duplicate|unsupported|network|scheme|payment)_[A-Za-z0-9_.-]{1,159}\b/)?.[0];
  if (protocolCode) return protocolCode;
  if (/^[A-Za-z0-9_.:-]{1,160}$/.test(text)) return text;
  if (/facilitator\s+verify\s+failed/i.test(text)) return "facilitator_verify_failed";
  if (/facilitator\s+settle\s+failed/i.test(text)) return "facilitator_settle_failed";
  if (/no matching payment requirements/i.test(text)) return "no_matching_payment_requirements";
  if (/payment\s+verification\s+failed/i.test(text)) return "payment_verification_failed";
  if (/invalid[^\n]{0,80}payload/i.test(text)) return "invalid_payment_payload";
  return "payment_rejected";
}

async function handleSummarize(req: any, res: any) {
  try {
    const url = String(req.query.url ?? "");
    if (!url) return res.status(400).json({ error: "missing ?url=" });
    res.json(await summarizeUrl(url));
  } catch (e: any) {
    fail(res, 400, e, "summarize failed");
  }
}
async function handleGithub(req: any, res: any) {
  try {
    const repo = String(req.query.repo ?? "");
    if (!repo) return res.status(400).json({ error: "missing ?repo=owner/name" });
    res.json(await githubStats(repo));
  } catch (e: any) {
    fail(res, 400, e, "github-stats failed");
  }
}
async function handleSignals(req: any, res: any) {
  try {
    res.json(await signalPack(String(req.query.assets ?? "bitcoin,ethereum,solana")));
  } catch (e: any) {
    fail(res, 502, e, "signal-pack failed");
  }
}
async function handleReadme(req: any, res: any) {
  try {
    const repo = String(req.query.repo ?? "");
    if (!repo) return res.status(400).json({ error: "missing ?repo=owner/name" });
    res.json(await readmeAudit(repo));
  } catch (e: any) {
    fail(res, 400, e, "readme-audit failed");
  }
}
async function handleBatch(req: any, res: any) {
  try {
    res.json(await summarizeBatch((req.body as any)?.urls));
  } catch (e: any) {
    fail(res, 400, e, "summarize-batch failed");
  }
}
async function handleArb(req: any, res: any) {
  try {
    res.json(await arbScan(String(req.query.tokens ?? "bitcoin,ethereum,solana"), Number(req.query.size ?? 5)));
  } catch (e: any) {
    fail(res, 502, e, "arb-scan failed");
  }
}
async function handleTreasury(req: any, res: any) {
  try {
    res.json(await treasuryQuote(Number(req.query.amount ?? 100)));
  } catch (e: any) {
    fail(res, 502, e, "treasury-quote failed");
  }
}

async function armX402() {
  if (!HAS_SELLER_KEYS) {
    if (ENV === "production") {
      console.error("[x402] FATAL: production requires CDP_API_KEY_ID + CDP_API_KEY_SECRET + valid X402_PAY_TO. Refusing to serve paid routes unprotected.");
      process.exit(1);
    }
    console.log(`[x402] FREE-MODE (development only) payTo=${PAY_TO} — add CDP_API_KEY_ID/SECRET to require payment.`);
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
    payToConfig: { type: "address", evm: PAY_TO },
    routes: {
      "GET /api/summarize": { price: PRICES["GET /api/summarize"], networks: NETWORKS as any, description: "Summarize any public URL into key points. Use when you need the gist of a page without reading it.",
        extensions: { ...declareDiscoveryExtension({ input: { url: "https://example.com" }, inputSchema: { properties: { url: { type: "string", description: "Public http(s) URL to summarize" } }, required: ["url"] }, output: { example: { url: "https://example.com/", title: "Example Domain", summary: "...", keyPoints: ["..."] } } }) } },
      "GET /api/github-stats": { price: PRICES["GET /api/github-stats"], networks: NETWORKS as any, description: "Health check for any public GitHub repo: stars, forks, open issues, language. Use when evaluating a dependency or investment.",
        extensions: { ...declareDiscoveryExtension({ input: { repo: "coinbase/x402" }, inputSchema: { properties: { repo: { type: "string", description: "owner/name, e.g. coinbase/x402" } }, required: ["repo"] }, output: { example: { repo: "coinbase/x402", stars: 152, forks: 209, openIssues: 180, language: "TypeScript" } } }) } },
      "GET /api/signal-pack": { price: PRICES["GET /api/signal-pack"], networks: NETWORKS as any, description: "Crypto momentum snapshot with 24h changes and paper signals. Not financial advice. Use for market overviews.",
        extensions: { ...declareDiscoveryExtension({ input: { assets: "bitcoin,ethereum" }, inputSchema: { properties: { assets: { type: "string", description: "Comma-separated CoinGecko ids, max 10" } }, required: [] }, output: { example: { rows: [{ asset: "bitcoin", usd: 77000, change24h: -0.4, signal: "range" }] } } }) } },
      "GET /api/readme-audit": { price: PRICES["GET /api/readme-audit"], networks: NETWORKS as any, description: "README quality audit with 5-point score and gap list. Use before depending on an open-source repo.",
        extensions: { ...declareDiscoveryExtension({ input: { repo: "coinbase/x402" }, inputSchema: { properties: { repo: { type: "string", description: "owner/name" } }, required: ["repo"] }, output: { example: { repo: "coinbase/x402", score: "5/5", gaps: [] } } }) } },
      "POST /api/summarize-batch": { price: PRICES["POST /api/summarize-batch"], networks: NETWORKS as any, description: "Summarize up to 10 URLs in one call with a combined brief. Use for research roundups.",
        extensions: { ...declareDiscoveryExtension({ bodyType: "json", input: { urls: ["https://example.com"] }, inputSchema: { properties: { urls: { type: "array", description: "1-10 public URLs", items: { type: "string" } } }, required: ["urls"] }, output: { example: { count: 1, combined: "..." } } }) } },
      "GET /api/arb-scan": { price: PRICES["GET /api/arb-scan"], networks: NETWORKS as any, description: "Paper cross-venue spread scan with gas and slippage math. Signals only, never executes. Use for dislocation watch.",
        extensions: { ...declareDiscoveryExtension({ input: { tokens: "bitcoin,ethereum", size: "5" }, inputSchema: { properties: { tokens: { type: "string", description: "Comma-separated ids" }, size: { type: "string", description: "Position size USDC" } }, required: [] }, output: { example: { rows: [{ asset: "bitcoin", spreadBps: -7.7, verdict: "no-edge" }] } } }) } },
      "GET /api/treasury-quote": { price: PRICES["GET /api/treasury-quote"], networks: NETWORKS as any, description: "Live Aave v3 Base USDC yield quote with funding gate. Paper quote only, no deposits. Use when pricing idle-capital yield.",
        extensions: { ...declareDiscoveryExtension({ input: { amount: "100" }, inputSchema: { properties: { amount: { type: "string", description: "USDC amount to quote" } }, required: [] }, output: { example: { apyPct: 3.51, projectedYearlyUsdc: 3.51 } } }) } },
    },
  });
  server.server.onVerifyFailure(async ({ error }: { error: unknown }) => {
    console.error(`[x402] verification failure: ${safeProtocolFailureCategory(error)}`);
  });
  server.server.onSettleFailure(async ({ error }: { error: unknown }) => {
    console.error(`[x402] settlement failure: ${safeProtocolFailureCategory(error)}`);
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
// It must be registered before armX402 attaches its route handlers so matched
// paid routes cannot bypass the limiter or the 402 funnel meter. No PII.
app.use("/api/", (req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    try {
      const route = `${req.method} ${req.path}`;
      const rawRef = String(req.query.ref ?? "");
      const ref = /^[A-Za-z0-9-_]{1,64}$/.test(rawRef) ? rawRef : ""; // allowlisted campaign ids only (Codex #9)
      recordCall(route, NETWORKS[0] ?? "unknown", routeAmount(route, PRICES), res.statusCode < 400, Date.now() - start, ref);
    } catch {}
  });
  next();
});
// Paid endpoints cost upstream quota, so they get a tighter throttle. Keep it
// after the meter so rejected requests remain observable without adding any
// payment or credential data to the record.
app.use("/api/", apiLimiter);

await armX402();
assertRuntimeDatabaseReady();
applyReviewedReceiptBundle(getDatabase());
ensureProductCatalog();
app.listen(PORT, () => {
  console.log(`profit-suite on :${PORT} env=${ENV}`);
  const scheduler = startRevenuePipelineScheduler();
  console.log(`[revenue-pipeline] daily scheduler ${scheduler.enabled ? "enabled" : "disabled"}`);
});
