import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { createArtifact } from "./artifacts.js";
import { getDatabase, withWriteTransaction } from "./database.js";
import { withJobLock } from "./locks.js";
import { portfolioOverview } from "./portfolio.js";
import { getUnitState } from "./unit-state.js";
import { safeErrorMessage } from "./log-safe.js";
import { arbScan } from "../services/arb-scan.js";
import { treasuryQuote } from "../treasury.js";
import type { UnitId } from "./types.js";

type Verdict = "eligible" | "ineligible" | "insufficient_data";
type Status = "running" | "completed" | "skipped" | "failed";
export interface ShadowDecision {
  lane: "website" | "spot" | "yield";
  verdict: Verdict;
  reason: string;
  proposedSizeUsdc: string | null;
  source: string;
  quotedAt: string | null;
  ageSeconds: number | null;
  costs: string;
  gates: string[];
}
export interface AutonomyRun {
  id: string;
  inputSha256: string;
  unitId: UnitId | null;
  action: string;
  verdict: Verdict;
  status: Status;
  reason: string;
  artifactId: string | null;
  shadow: ShadowDecision[];
  startedAt: string;
  completedAt: string | null;
}

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MAX_QUOTE_AGE_MS = 5 * 60_000;

export function chooseLocalAction(briefs: ReturnType<typeof portfolioOverview>["decisionBriefs"]) {
  const priority: UnitId[] = ["payments", "data", "freelance", "growth", "labs", "kernel", "treasury", "markets", "security"];
  for (const unitId of priority) {
    const brief = briefs.find((item) => item.unitId === unitId);
    if (!brief || brief.status !== "active" || brief.prompt === "consider_pausing" || brief.currentMilestone?.outcome === "missed" || brief.currentMilestone?.outcome === "superseded") continue;
    if (!brief.proofFor.length || brief.budget?.overEnvelope) continue;
    return { unitId, action: "autonomy_assessment" as const, verdict: "eligible" as const, reason: `Record a bounded assessment of ${unitId}'s existing proof and next missing evidence.` };
  }
  return { unitId: null, action: "skip" as const, verdict: "insufficient_data" as const, reason: "No active unit has sufficient bounded proof for an automatic local assessment." };
}

function quoteAge(quotedAt: string | null, now: Date): number | null {
  const value = quotedAt ? Date.parse(quotedAt) : NaN;
  return Number.isFinite(value) ? Math.round((now.getTime() - value) / 1000) : null;
}

export function spotShadow(quote: { generatedAt: string; rows: Array<{ verdict?: string; liquidityUsd?: number; volume24h?: number; netBps?: number }> } | null, now = new Date()): ShadowDecision {
  const ageSeconds = quoteAge(quote?.generatedAt ?? null, now);
  const row = quote?.rows[0];
  const fresh = ageSeconds !== null && ageSeconds >= 0 && ageSeconds * 1000 <= MAX_QUOTE_AGE_MS;
  const verdict: Verdict = !fresh || !row || !Number.isFinite(row.netBps) ? "insufficient_data" : row.verdict === "WATCH-paper-only" && (row.liquidityUsd ?? 0) >= 35_000 && (row.volume24h ?? 0) >= 50 ? "eligible" : "ineligible";
  return { lane: "spot", verdict, reason: verdict === "eligible" ? "Paper-only Base ETH observation passes the existing scanner gate; this is not a trade instruction." : verdict === "insufficient_data" ? "A fresh, complete spot observation is unavailable." : "The paper spot observation does not pass the scanner gate.", proposedSizeUsdc: "5.000000", source: "CoinGecko + DEX Screener Base paper scanner", quotedAt: quote?.generatedAt ?? null, ageSeconds, costs: row && Number.isFinite(row.netBps) ? `Scanner-estimated net after gas and slippage: ${row.netBps} bps; not an executable quote.` : "Gas, slippage, and venue fees unverified.", gates: ["Shadow candidate only", "Live trading disabled", "No leverage, swap, wallet, or order connector"] };
}

export function yieldShadow(quote: { apyPct: number; gate: { canFund: boolean; externalRevenue: number; tranche1Target: number } } | null, quotedAt: string | null, now = new Date()): ShadowDecision {
  const ageSeconds = quoteAge(quotedAt, now);
  const fresh = ageSeconds !== null && ageSeconds >= 0 && ageSeconds * 1000 <= MAX_QUOTE_AGE_MS;
  const verdict: Verdict = !fresh || !quote || !Number.isFinite(quote.apyPct) ? "insufficient_data" : quote.gate.canFund ? "eligible" : "ineligible";
  return { lane: "yield", verdict, reason: verdict === "eligible" ? "The existing revenue gate passes for a paper Aave Base USDC quote; no deposit is authorized." : verdict === "insufficient_data" ? "A fresh, complete yield quote is unavailable." : `External revenue ${quote?.gate.externalRevenue ?? 0} is below the existing ${quote?.gate.tranche1Target ?? 500} USDC funding gate.`, proposedSizeUsdc: "5.000000", source: "Aave V3 Base USDC read-only rate observation", quotedAt, ageSeconds, costs: quote ? `Observed variable supply APY ${quote.apyPct}%; gas, withdrawal cost, and protocol risk not priced.` : "Gas, withdrawal cost, and protocol risk unverified.", gates: ["Shadow candidate only", "Live deposits and withdrawals disabled", "Existing $500 external-revenue gate retained"] };
}

function previewHtml(site: string, css: string, calls: number, successful: number, sourceHash: string, styleHash: string): string {
  const oldText = "Paid API calls on Base. No account required.";
  const newText = `Operating meter: ${calls} requests, ${successful} successful responses. Requests may include probes; these figures are not customers, verified settlement, or profit.`;
  const banner = `<aside style="position:relative;z-index:2;margin:0;padding:18px 34px;background:#dce4d6;border-bottom:2px solid #405d45;color:#202720;font:13px/1.5 system-ui"><strong>⊙ Local preview only — not published.</strong> Proposed diff: <del>− ${escapeHtml(oldText)}</del> <ins>+ ${escapeHtml(newText)}</ins><br>Evidence: public operational meter. Rollback target: public/index.html SHA-256 ${sourceHash} and public/home.css SHA-256 ${styleHash}. The tracked site was not changed.</aside>`;
  return site.replace(`<p data-preview-target>${oldText}</p>`, `<p data-preview-target>${escapeHtml(newText)}</p>`).replace("<body>", `<body>${banner}`).replace('<link rel="stylesheet" href="/home.css">', `<style>${css}</style>`).replace('<script src="/index.js" defer></script>', "");
}

const COLLECTION = "autonomy-runs";
function rowToRun(row: { payload_json: string }): AutonomyRun { return JSON.parse(row.payload_json) as AutonomyRun; }

export function listAutonomyRuns(db: Database.Database = getDatabase(), limit = 20): AutonomyRun[] {
  const bounded = Math.max(1, Math.min(20, Math.trunc(limit)));
  return (db.prepare("SELECT payload_json FROM import_records WHERE collection=? ORDER BY source_index DESC, source_id DESC LIMIT ?").all(COLLECTION, bounded) as { payload_json: string }[]).map(rowToRun);
}

/** The only automatic execution path: a manual, locked one-shot local artifact. */
export async function runAutonomy(idempotencyKey: string, deps: { spot?: () => ReturnType<typeof arbScan>; yield?: () => ReturnType<typeof treasuryQuote>; artifact?: typeof createArtifact } = {}): Promise<AutonomyRun> {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("autonomy idempotency key is invalid");
  return withJobLock("autonomy:once", async () => {
    const db = getDatabase();
    const prior = db.prepare("SELECT payload_json FROM import_records WHERE collection=? AND source_id=?").get(COLLECTION, idempotencyKey) as { payload_json: string } | undefined;
    if (prior) return rowToRun(prior);
    const now = new Date();
    const portfolio = portfolioOverview(db, now);
    const selected = chooseLocalAction(portfolio.decisionBriefs);
    const site = readFileSync(path.resolve("public/index.html"), "utf8");
    const css = readFileSync(path.resolve("public/home.css"), "utf8");
    const sourceHash = sha(site);
    const styleHash = sha(css);
    const metrics = db.prepare("SELECT COUNT(*) AS calls, COALESCE(SUM(ok),0) AS successful FROM meter_events").get() as { calls: number; successful: number };
    const [spot, yieldQuote] = await Promise.all([
      (deps.spot ?? (() => arbScan("ethereum", 5)))().catch(() => null),
      (deps.yield ?? (() => treasuryQuote(5)))().then((value) => ({ value, at: new Date().toISOString() })).catch(() => null),
    ]);
    const evaluatedAt = new Date();
    const shadow: ShadowDecision[] = [
      { lane: "website", verdict: "eligible", reason: "A local, evidence-labeled preview can be rendered without publishing.", proposedSizeUsdc: null, source: `public/index.html sha256:${sourceHash}`, quotedAt: now.toISOString(), ageSeconds: 0, costs: "No publishing or financial cost incurred.", gates: ["Local preview only", "No deploy or network write"] },
      spotShadow(spot, evaluatedAt), yieldShadow(yieldQuote?.value ?? null, yieldQuote?.at ?? null, evaluatedAt),
    ];
    const inputSha256 = sha(JSON.stringify({ briefs: portfolio.decisionBriefs, sourceHash, styleHash, metrics, shadow }));
    const id = `autonomy-${randomUUID()}`;
    const run: AutonomyRun = { id, inputSha256, unitId: selected.unitId, action: selected.action, verdict: selected.verdict, status: "running", reason: selected.reason, artifactId: null, shadow, startedAt: now.toISOString(), completedAt: null };
    db.prepare("INSERT INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES (?,?,?,?,?,?)").run(COLLECTION, idempotencyKey, "runtime:autonomy", now.getTime(), JSON.stringify(run), now.toISOString());
    try {
      // Recheck status immediately before any local write; never route through a proposal connector.
      if (selected.unitId && getUnitState(selected.unitId).status !== "active") throw new Error("selected unit is no longer active");
      if (!site.includes("<p data-preview-target>Paid API calls on Base. No account required.</p>")) throw new Error("site preview anchor changed; no preview was generated");
      const preview = (deps.artifact ?? createArtifact)("kernel", "autonomy_site_preview", previewHtml(site, css, metrics.calls, metrics.successful, sourceHash, styleHash), "autonomy-preview-v1", { sourceSha256: sourceHash, styleSha256: styleHash, runId: id }, "html");
      run.artifactId = preview.id;
      db.prepare("UPDATE import_records SET payload_json=?, imported_at=? WHERE collection=? AND source_id=?").run(JSON.stringify(run), new Date().toISOString(), COLLECTION, idempotencyKey);
      const assessment = selected.unitId ? (deps.artifact ?? createArtifact)(selected.unitId, "autonomy_assessment", JSON.stringify({ schemaVersion: "autonomy-assessment-v1", runId: id, inputSha256, unitId: selected.unitId, reason: selected.reason, brief: portfolio.decisionBriefs.find((item) => item.unitId === selected.unitId), shadow, previewArtifactId: preview.id }, null, 2), "autonomy-assessment-v1", { runId: id }) : null;
      const status: Status = selected.unitId ? "completed" : "skipped";
      const completedAt = new Date().toISOString();
      run.status = status;
      run.artifactId = assessment?.id ?? preview.id;
      run.completedAt = completedAt;
      withWriteTransaction((tx) => {
        tx.prepare("UPDATE import_records SET payload_json=?, imported_at=? WHERE collection=? AND source_id=?").run(JSON.stringify(run), completedAt, COLLECTION, idempotencyKey);
        tx.prepare("INSERT INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(`event-${id}`, selected.unitId ?? "kernel", "agent", "autonomy_run", `autonomy:${id}`, status === "completed" ? "completed" : "skipped", JSON.stringify({ runId: id, action: selected.action, inputSha256 }), JSON.stringify([preview.id, ...(assessment ? [assessment.id] : [])]), completedAt);
      });
    } catch (error) {
      const message = safeErrorMessage(error);
      run.status = "failed";
      run.reason = message;
      run.completedAt = new Date().toISOString();
      withWriteTransaction((tx) => {
        tx.prepare("UPDATE import_records SET payload_json=?, imported_at=? WHERE collection=? AND source_id=?").run(JSON.stringify(run), run.completedAt, COLLECTION, idempotencyKey);
        tx.prepare("INSERT INTO events(id,unit_id,actor,action,idempotency_key,outcome,payload_json,evidence_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(`event-${id}`, selected.unitId ?? "kernel", "agent", "autonomy_run", `autonomy:${id}`, "failed", JSON.stringify({ runId: id, action: selected.action }), "[]", new Date().toISOString());
      });
    }
    return run;
  }, 15 * 60_000);
}
