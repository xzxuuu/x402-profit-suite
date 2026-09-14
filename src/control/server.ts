import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { loadLedger, summary } from "../ledger.js";
import { PRICES } from "../config.js";
import { meterSummary } from "../meter.js";
import { listUnitStates } from "../kernel/unit-state.js";
import { approvalFor, approveProposal, getProposal, listProposals, rejectProposal } from "../kernel/proposals.js";
import { executeLocalProposal, listArtifacts } from "../kernel/artifacts.js";
import { safeErrorMessage } from "../kernel/log-safe.js";
import { ensureProductCatalog, listProducts } from "../kernel/catalog.js";
import { listFreelanceJobs } from "../kernel/jobs.js";
import { freelanceNext } from "../kernel/freelance-next.js";
import { listSecurityTargets } from "../kernel/security.js";
import { listAssetLots, listPaperPositions } from "../kernel/assets.js";
import { listJobLocks } from "../kernel/locks.js";
import { paymentMetrics } from "../kernel/payments.js";
import { assertRuntimeDatabaseReady, getDatabase } from "../kernel/database.js";
import { revenueOverview } from "../kernel/revenue.js";

const DEFAULT_PORT = 8403;
const writeMode = process.argv.includes("--write-mode");
const port = Number(process.env.OPS_PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("OPS_PORT must be an integer between 1 and 65535");

const app = express();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/ops");
const session = crypto.randomBytes(24).toString("hex");

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  next();
});

function setSession(res: express.Response): void {
  res.setHeader("Set-Cookie", `ops_session=${session}; Path=/; HttpOnly; SameSite=Strict`);
}

function hasSession(req: express.Request): boolean {
  const cookie = req.get("cookie") ?? "";
  return cookie.split(";").some((part) => part.trim() === `ops_session=${session}`);
}

function sameOrigin(req: express.Request): boolean {
  const origin = req.get("origin");
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

function requireWrite(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!writeMode) {
    res.status(403).json({ error: "operator console is read-only; restart with --write-mode" });
    return;
  }
  if (!sameOrigin(req) || !hasSession(req)) {
    res.status(403).json({ error: "operator session or origin check failed" });
    return;
  }
  next();
}

function parseReason(body: unknown): string {
  const reason = typeof body === "object" && body !== null ? String((body as any).reason ?? "") : "";
  if (reason.length > 1000) throw new Error("reason is too long");
  return reason || "operator decision";
}

function mutationBody(body: unknown): { proposalHash: string; idempotencyKey: string; reason: string } {
  if (!body || typeof body !== "object") throw new Error("mutation body is required");
  const value = body as Record<string, unknown>;
  const proposalHash = String(value.proposalHash ?? "");
  const idempotencyKey = String(value.idempotencyKey ?? "");
  if (!/^[a-f0-9]{64}$/.test(proposalHash)) throw new Error("proposalHash is required");
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("idempotencyKey is required");
  return { proposalHash, idempotencyKey, reason: parseReason(body) };
}

app.get("/", (_req, res) => {
  setSession(res);
  res.sendFile(path.join(root, "index.html"));
});
app.use(express.static(root, { index: false, dotfiles: "deny" }));

app.get("/api/overview", (_req, res) => {
  ensureProductCatalog();
  const ledger = summary(loadLedger());
  const proposals = listProposals();
  res.json({
    writeMode,
    ledger,
    revenue: revenueOverview(getDatabase()),
    meter: meterSummary(PRICES),
    paymentMetrics: paymentMetrics(),
    units: listUnitStates().map(({ id, name, mandate, status, defaultRisk, budgetMicros, killCriteria, policyVersion }) => ({ id, name, mandate, status, defaultRisk, budgetMicros, killCriteria, policyVersion })),
    proposalCounts: proposals.reduce<Record<string, number>>((counts, proposal) => { counts[proposal.status] = (counts[proposal.status] ?? 0) + 1; return counts; }, {}),
    artifacts: listArtifacts().slice(0, 20),
    products: listProducts(),
    freelance: listFreelanceJobs().slice(0, 50),
    freelanceNext: freelanceNext(listFreelanceJobs()).slice(0, 20),
    securityTargets: listSecurityTargets().slice(0, 50),
    assetLots: listAssetLots().slice(0, 50),
    paperPositions: listPaperPositions().slice(0, 50),
    locks: listJobLocks(),
  });
});

app.get("/api/proposals", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  res.json(listProposals(status as any).map((proposal) => ({ ...proposal, approval: approvalFor(proposal.id) ?? null })));
});

app.get("/api/products", (_req, res) => {
  try {
    ensureProductCatalog();
    res.json(listProducts());
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error) });
  }
});

app.get("/api/freelance", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status as any : undefined;
  try { res.json(listFreelanceJobs(status)); } catch (error) { res.status(400).json({ error: safeErrorMessage(error) }); }
});

app.get("/api/security-targets", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status as any : undefined;
  try { res.json(listSecurityTargets(status)); } catch (error) { res.status(400).json({ error: safeErrorMessage(error) }); }
});

app.post("/api/proposals/:id/approve", requireWrite, (req, res) => {
  try {
    const mutation = mutationBody(req.body);
    const proposal = approveProposal(req.params.id, "owner", mutation.reason, mutation.proposalHash, mutation.idempotencyKey);
    res.json({ id: proposal.id, status: proposal.status, proposalHash: proposal.proposalHash });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error) });
  }
});

app.post("/api/proposals/:id/reject", requireWrite, (req, res) => {
  try {
    const mutation = mutationBody(req.body);
    const proposal = rejectProposal(req.params.id, "owner", mutation.reason, mutation.proposalHash, mutation.idempotencyKey);
    res.json({ id: proposal.id, status: proposal.status });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error) });
  }
});

app.post("/api/proposals/:id/execute", requireWrite, async (req, res) => {
  try {
    const mutation = mutationBody(req.body);
    const proposal = getProposal(req.params.id);
    if (!proposal) throw new Error("proposal not found");
    if (proposal.proposalHash !== mutation.proposalHash) throw new Error("proposal hash mismatch");
    const result = await executeLocalProposal(req.params.id, "owner", mutation.proposalHash, mutation.idempotencyKey);
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error) });
  }
});

assertRuntimeDatabaseReady();
app.listen(port, "127.0.0.1", () => {
  console.log(`[ops] local console listening on http://127.0.0.1:${port} mode=${writeMode ? "write" : "read-only"}`);
  if (writeMode) console.log(`[ops] write-mode session token (terminal only): ${session}`);
});
