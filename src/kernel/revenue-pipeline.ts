import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { readAllowlistedJson } from "../agents/sources.js";
import { getDatabase, withWriteTransaction } from "./database.js";
import { createArtifact } from "./artifacts.js";
import { acquireJobLock, releaseJobLock, type JobLock } from "./locks.js";
import { receiptReviewCandidates } from "./receipt-classifications.js";
import { getUnitState } from "./unit-state.js";
import { OPPORTUNITY_UNIT_IDS, isOpportunityUnit } from "./units.js";
import { safeErrorMessage } from "./log-safe.js";
import type { UnitId } from "./types.js";

const RUNS = "revenue-pipeline-crypto-security-v2-runs";
const OPPORTUNITIES = "revenue-pipeline-crypto-security-v2-opportunities";
const LEGACY_RUNS = "revenue-pipeline-runs-v1";
const LEGACY_OPPORTUNITIES = "revenue-pipeline-opportunities-v1";
const ZONE = "Europe/Amsterdam";
const LOCK_NAME = "revenue-pipeline:daily";
const FRESH_RECEIPT_DAYS = 90;
const FRESH_MARKET_HOURS = 24;

export type OpportunityVerdict = "eligible" | "ineligible" | "insufficient_data";
export type EvidenceFreshness = "fresh" | "stale" | "missing" | "conflicting" | "unknown";
type GateState = "pass" | "fail" | "unknown";
type RunStatus = "running" | "completed" | "skipped" | "failed";

export interface PipelineEvidence {
  label: string;
  source: string;
  observedAt: string | null;
  ageSeconds: number | null;
  freshness: EvidenceFreshness;
  fact: string;
}

export interface OpportunityGate { label: string; state: GateState; reason: string; }
export interface OpportunityRankFactors {
  timeToCashDays: number | null;
  deliveryReadiness: number;
  repeatability: "proven" | "some_receipts_payer_unknown" | "unproven";
  effortHours: number | null;
  knownCosts: "low" | "medium" | "high" | "unknown";
  risk: "low" | "medium" | "high";
}

export interface RevenueOpportunity {
  id: string;
  runId: string;
  unitId: UnitId;
  offerKey: string;
  buyerHypothesis: string;
  offerHypothesis: string;
  evidence: PipelineEvidence[];
  freshness: EvidenceFreshness;
  pricingHypothesis: string;
  knownCosts: string[];
  unknownCosts: string[];
  status: OpportunityVerdict;
  statusReason: string;
  ownerInputNeeded: string[];
  policyGates: OpportunityGate[];
  rankFactors: OpportunityRankFactors;
  artifactRefs: Array<{ id: string; kind: string; sha256: string; createdAt: string }>;
  supportingDetails?: { taskId: string; title: string; url: string; listedReward: string | null };
}

export interface RevenuePipelineRun {
  id: string;
  runKey: string;
  scope?: "crypto-security-v2" | "all-units-v1";
  timezone: string;
  scheduledDay: string;
  status: RunStatus;
  startedAt: string;
  completedAt: string | null;
  inputSha256: string | null;
  policyVerdict: "eligible" | "skip";
  reason: string;
  selectedOpportunityId: string | null;
  artifact: { id: string; kind: string; sha256: string; createdAt: string } | null;
  opportunityCount: number;
  model: null;
  externalEffects: {
    messageSent: false;
    reportSubmitted: false;
    publicContentChanged: false;
    priceOrRouteChanged: false;
    spendOrSignature: false;
    tradeOrDeposit: false;
    accountingEntry: false;
  };
}

export interface MarketObservation {
  snapshotId: string;
  sha256: string;
  observedAt: string;
  source: string;
  sourceUrl?: string;
  rows: Array<{ asset: string; usd: number; change24h: number | null }>;
}

export interface BountyListing {
  id: string;
  title: string;
  url: string;
  status: "open" | "unknown" | "conflicting";
  securityRelevant: boolean;
  bountyCents: number | null;
}

export interface BountyBoardObservation {
  snapshotId: string;
  sha256: string;
  observedAt: string;
  source: string;
  sourceUrl?: string;
  tasks: BountyListing[];
}

export interface PipelineDependencies {
  now?: () => Date;
  marketReader?: (at: Date) => Promise<MarketObservation>;
  bountyReader?: (at: Date) => Promise<BountyBoardObservation | null>;
  artifact?: typeof createArtifact;
}

const FALSE_EFFECTS: RevenuePipelineRun["externalEffects"] = {
  messageSent: false,
  reportSubmitted: false,
  publicContentChanged: false,
  priceOrRouteChanged: false,
  spendOrSignature: false,
  tradeOrDeposit: false,
  accountingEntry: false,
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function zoneParts(value: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(value);
  const field = (name: string) => Number(parts.find((part) => part.type === name)?.value);
  return { year: field("year"), month: field("month"), day: field("day"), hour: field("hour"), minute: field("minute"), second: field("second") };
}

export function revenuePipelineDayKey(at = new Date()): string {
  const { year, month, day } = zoneParts(at);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function localAmsterdamToUtc(year: number, month: number, day: number, hour: number, minute = 0): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = targetAsUtc;
  for (let attempt = 0; attempt < 4; attempt++) {
    const observed = zoneParts(new Date(guess));
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute, observed.second);
    const correction = targetAsUtc - observedAsUtc;
    guess += correction;
    if (correction === 0) break;
  }
  return new Date(guess);
}

/** Next 09:00 local Amsterdam wall-clock time, DST-safe because the scheduled hour is unambiguous. */
export function nextRevenuePipelineAt(now = new Date()): Date {
  const local = zoneParts(now);
  let targetDay = new Date(Date.UTC(local.year, local.month - 1, local.day));
  if (local.hour > 9 || (local.hour === 9 && (local.minute > 0 || local.second > 0))) targetDay = new Date(targetDay.getTime() + 86_400_000);
  return localAmsterdamToUtc(targetDay.getUTCFullYear(), targetDay.getUTCMonth() + 1, targetDay.getUTCDate(), 9);
}

function parseRun(value: string): RevenuePipelineRun {
  return JSON.parse(value) as RevenuePipelineRun;
}

function readRunByKey(db: Database.Database, key: string): RevenuePipelineRun | undefined {
  const row = db.prepare("SELECT payload_json FROM import_records WHERE collection=? AND source_id=?").get(RUNS, key) as { payload_json: string } | undefined;
  return row ? parseRun(row.payload_json) : undefined;
}

function readLatestOpportunities(db: Database.Database, runId?: string): RevenueOpportunity[] {
  const rows = (runId
    ? db.prepare("SELECT payload_json FROM import_records WHERE collection=? AND source_id LIKE ? ORDER BY source_index").all(OPPORTUNITIES, `${runId}:%`)
    : db.prepare("SELECT payload_json FROM import_records WHERE collection=? ORDER BY imported_at DESC, source_index").all(OPPORTUNITIES)) as { payload_json: string }[];
  return rows.map((row) => JSON.parse(row.payload_json) as RevenueOpportunity);
}

function safeRunError(error: unknown): string {
  return safeErrorMessage(error).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 400);
}

function ageSeconds(at: string | null, now: Date): number | null {
  if (!at) return null;
  const parsed = Date.parse(at);
  return Number.isFinite(parsed) ? Math.floor((now.getTime() - parsed) / 1000) : null;
}

function freshness(at: string | null, maxAgeMs: number, now: Date): EvidenceFreshness {
  const age = ageSeconds(at, now);
  if (age === null) return "missing";
  if (age < 0) return "conflicting";
  return age * 1000 <= maxAgeMs ? "fresh" : "stale";
}

async function defaultMarketReader(at: Date): Promise<MarketObservation> {
  const source = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin%2Cethereum%2Csolana&vs_currencies=usd&include_24hr_change=true";
  const raw = await readAllowlistedJson(source, 8_000) as Record<string, unknown>;
  const rows: MarketObservation["rows"] = [];
  for (const asset of ["bitcoin", "ethereum", "solana"]) {
    const row = raw?.[asset] as Record<string, unknown> | undefined;
    if (!row || typeof row.usd !== "number" || !Number.isFinite(row.usd) || row.usd <= 0) continue;
    const change = typeof row.usd_24h_change === "number" && Number.isFinite(row.usd_24h_change) ? row.usd_24h_change : null;
    rows.push({ asset, usd: row.usd, change24h: change === null ? null : Math.round(change * 100) / 100 });
  }
  if (!rows.length) throw new Error("crypto market source returned no valid observations");
  const body = { observedAt: at.toISOString(), source: "CoinGecko public simple-price endpoint", sourceUrl: source, rows };
  const snapshot = withWriteTransaction((db) => {
    const id = `snapshot-${sha256(JSON.stringify(body)).slice(0, 32)}`;
    const hash = sha256(JSON.stringify(body));
    db.prepare("INSERT OR IGNORE INTO source_snapshots(id, source, retrieved_at, schema_version, sha256, freshness, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, "revenue-pipeline:coingecko", body.observedAt, "crypto-market-v1", hash, "fresh", JSON.stringify(body));
    return { id, sha256: hash };
  });
  return { snapshotId: snapshot.id, sha256: snapshot.sha256, observedAt: body.observedAt, source: body.source, sourceUrl: body.sourceUrl, rows };
}

function cleanLabel(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return cleaned || null;
}

export function taskBountyStatus(value: unknown): BountyListing["status"] {
  const state = cleanLabel(value, 40)?.toLowerCase();
  return state && ["open", "active", "available"].includes(state) ? "open" : "unknown";
}

/** Collapse identical feed duplicates; contradictory copies of one target are marked and cannot pass policy. */
export function reconcileBountyListings(tasks: BountyListing[]): BountyListing[] {
  const byUrl = new Map<string, BountyListing>();
  for (const task of tasks) {
    const previous = byUrl.get(task.url);
    if (!previous) { byUrl.set(task.url, { ...task }); continue; }
    const same = previous.id === task.id && previous.title === task.title && previous.status === task.status && previous.securityRelevant === task.securityRelevant && previous.bountyCents === task.bountyCents;
    if (!same) byUrl.set(task.url, { ...previous, status: "conflicting", bountyCents: null });
  }
  return [...byUrl.values()].sort((a, b) => a.url.localeCompare(b.url) || a.id.localeCompare(b.id));
}

async function defaultBountyReader(at: Date): Promise<BountyBoardObservation> {
  const url = "https://www.task-bounty.com/api/v1/tasks";
  const raw = await readAllowlistedJson(url, 8_000) as Record<string, unknown>;
  const listed = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.tasks) ? raw.tasks : null;
  if (!listed || listed.length > 500) throw new Error("TaskBounty source response has an invalid task list");
  const tasks: BountyListing[] = [];
  for (const entry of listed.slice(0, 200)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const task = entry as Record<string, unknown>;
    const id = cleanLabel(typeof task.id === "number" ? String(task.id) : task.id ?? task.task_id, 120);
    const title = cleanLabel(task.title, 180);
    const rawUrl = cleanLabel(task.github_issue_url ?? task.url, 500);
    if (!id || !title || !rawUrl) continue;
    let parsed: URL;
    try { parsed = new URL(rawUrl); } catch { continue; }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || !["github.com", "www.task-bounty.com"].includes(parsed.hostname.toLowerCase())) continue;
    const status = taskBountyStatus(task.status);
    const bountyCents = Number.isSafeInteger(task.bounty_cents) && Number(task.bounty_cents) >= 0 && Number(task.bounty_cents) <= 1_000_000_000 ? Number(task.bounty_cents) : null;
    const tags = [task.category, task.type, task.program, ...(Array.isArray(task.tags) ? task.tags.slice(0, 20) : []), ...(Array.isArray(task.labels) ? task.labels.slice(0, 20) : [])]
      .map((value) => cleanLabel(value, 80) ?? "").join(" ").toLowerCase();
    const securityRelevant = /\b(security|bug bounty|vulnerabilit|smart contract audit)\b/.test(`${title.toLowerCase()} ${tags}`);
    tasks.push({ id, title, url: parsed.href, status, securityRelevant, bountyCents });
  }
  const reconciled = reconcileBountyListings(tasks);
  const body = { observedAt: at.toISOString(), source: "TaskBounty public task API", sourceUrl: url, tasks: reconciled };
  const json = JSON.stringify(body);
  const hash = sha256(json);
  const snapshotId = `snapshot-${hash.slice(0, 32)}`;
  withWriteTransaction((db) => db.prepare("INSERT OR IGNORE INTO source_snapshots(id,source,retrieved_at,schema_version,sha256,freshness,data_json) VALUES (?,?,?,?,?,?,?)")
    .run(snapshotId, "revenue-pipeline:task-bounty", body.observedAt, "task-bounty-v1", hash, "fresh", json));
  return { snapshotId, sha256: hash, observedAt: body.observedAt, source: body.source, sourceUrl: body.sourceUrl, tasks: reconciled };
}

interface RevenueSignals {
  unitStates: Map<UnitId, string>;
  externalReceipts: Map<UnitId, Array<{ at: string; reviewedAt: string; ref: string }>>;
  receiptConflicts: Set<UnitId>;
  security: { active: number; expired: number; latestExpiry: string | null };
  authorizedScopes: Array<{ program: string; inScope: string[]; outOfScope: string[]; methods: string[] }>;
  expiredScopes: Array<{ program: string; inScope: string[]; outOfScope: string[]; methods: string[] }>;
}

function readSignals(db: Database.Database, now: Date): RevenueSignals {
  const states = db.prepare("SELECT id,status FROM units ORDER BY id").all() as Array<{ id: UnitId; status: string }>;
  const unitStates = new Map(states.map((unit) => [unit.id, unit.status]));
  const classifications = db.prepare("SELECT source_id, payload_json FROM import_records WHERE collection='receipt-classifications-v1'").all() as { source_id: string; payload_json: string }[];
  const annotated = new Map(classifications.map((row) => [row.source_id, JSON.parse(row.payload_json) as { category: string; independentPayerConfirmed: boolean; source: string; settlementRef: string; recordedAt: string }]));
  const candidates = receiptReviewCandidates(db);
  const externalReceipts = new Map<UnitId, Array<{ at: string; reviewedAt: string; ref: string }>>();
  const receiptConflicts = new Set<UnitId>();
  for (const item of candidates) {
    const unit = item.earning.unit === "holdco" ? "kernel" : item.earning.unit as UnitId;
    if (!isOpportunityUnit(unit)) continue;
    if (item.reason === "conflicting_classifications" || item.reason === "reused_settlement") receiptConflicts.add(unit);
    const annotation = annotated.get(item.earning.id);
    if (item.category !== "external_customer" || item.reason !== null || !annotation) continue;
    // This source is written only by classifyRecordedReceipt after finalized Base settlement verification.
    if (annotation.source !== "owner:local-receipt-review-v1" || annotation.independentPayerConfirmed !== true) continue;
    if (!/^eip155:8453:0x[a-f0-9]{64}:\d+$/.test(annotation.settlementRef)) { receiptConflicts.add(unit); continue; }
    const list = externalReceipts.get(unit) ?? [];
    list.push({ at: item.earning.ts, reviewedAt: annotation.recordedAt, ref: annotation.settlementRef });
    externalReceipts.set(unit, list);
  }
  for (const receipts of externalReceipts.values()) receipts.sort((a, b) => b.at.localeCompare(a.at) || a.ref.localeCompare(b.ref));
  const targets = db.prepare("SELECT program,in_scope_json,out_scope_json,allowed_methods_json,authorization_expires_at,status FROM security_targets").all() as Array<{ program: string; in_scope_json: string; out_scope_json: string; allowed_methods_json: string; authorization_expires_at: string; status: string }>;
  const current = targets.filter((target) => target.status === "active" && Date.parse(target.authorization_expires_at) > now.getTime());
  const expired = targets.filter((target) => target.status === "expired" || Date.parse(target.authorization_expires_at) <= now.getTime());
  return {
    unitStates,
    externalReceipts,
    receiptConflicts,
    security: { active: current.length, expired: expired.length, latestExpiry: current.map((target) => target.authorization_expires_at).sort().at(-1) ?? null },
    authorizedScopes: current.map((target) => ({ program: target.program, inScope: JSON.parse(target.in_scope_json) as string[], outOfScope: JSON.parse(target.out_scope_json) as string[], methods: JSON.parse(target.allowed_methods_json) as string[] })),
    expiredScopes: targets.filter((target) => Date.parse(target.authorization_expires_at) <= now.getTime()).map((target) => ({ program: target.program, inScope: JSON.parse(target.in_scope_json) as string[], outOfScope: JSON.parse(target.out_scope_json) as string[], methods: JSON.parse(target.allowed_methods_json) as string[] })),
  };
}

function evidenceFreshness(items: PipelineEvidence[]): EvidenceFreshness {
  if (items.some((item) => item.freshness === "conflicting")) return "conflicting";
    const core = items.filter((item) => ["Buyer receipts", "Public market snapshot", "Current bounty listings", "Source-listed reward", "Authorized scopes"].includes(item.label));
  if (core.some((item) => item.freshness === "stale")) return "stale";
  if (core.length && core.every((item) => item.freshness === "fresh")) return "fresh";
  if (core.some((item) => item.freshness === "missing")) return "missing";
  return "unknown";
}

function baseOpportunity(input: {
  runId: string; unitId: UnitId; offerKey: string; buyerHypothesis: string; offerHypothesis: string;
  pricingHypothesis: string; knownCosts: string[]; unknownCosts: string[]; evidence: PipelineEvidence[];
  status: OpportunityVerdict; statusReason: string; ownerInputNeeded: string[]; policyGates: OpportunityGate[];
  rankFactors: OpportunityRankFactors;
}): RevenueOpportunity {
  return { ...input, id: `${input.runId}:${input.unitId}:${input.offerKey}`, freshness: evidenceFreshness(input.evidence), artifactRefs: [] };
}

function receiptEvidence(unitId: UnitId, signals: RevenueSignals, now: Date): PipelineEvidence {
  const rows = signals.externalReceipts.get(unitId) ?? [];
  const latest = rows[0]?.at ?? null;
  const latestReview = rows.map((row) => row.reviewedAt).sort().at(-1) ?? null;
  const eventFreshness = freshness(latest, FRESH_RECEIPT_DAYS * 86_400_000, now);
  const reviewFreshness = freshness(latestReview, FRESH_RECEIPT_DAYS * 86_400_000, now);
  const conflict = signals.receiptConflicts.has(unitId);
  const state: EvidenceFreshness = conflict ? "conflicting" : eventFreshness === "stale" || reviewFreshness === "stale" ? "stale" : eventFreshness === "fresh" && reviewFreshness === "fresh" ? "fresh" : eventFreshness === "conflicting" || reviewFreshness === "conflicting" ? "conflicting" : "missing";
  const detail = conflict
    ? "Conflicting or reused receipt annotations are present; no customer-demand gate can pass."
    : rows.length
      ? `${rows.length} owner-reviewed Base settlement(s) have finalized-chain receipt evidence; economic event and review dates are both freshness-gated, and unique payer count is not stored.`
      : "No independently classified, finalized Base USDC customer receipt is recorded for this unit. Meter calls and owner tests do not count.";
  return { label: "Buyer receipts", source: "local receipt review", observedAt: latest, ageSeconds: ageSeconds(latest, now), freshness: state, fact: detail };
}

/** Only Crypto Intelligence and Authorized Security are active revenue-opportunity lanes. */
function createFocusedOpportunities(runId: string, now: Date, signals: RevenueSignals, market: MarketObservation | null, bounty: BountyBoardObservation | null): RevenueOpportunity[] {
  const active = (unit: UnitId) => signals.unitStates.get(unit) === "active";
  const inactiveGate = (unit: UnitId): OpportunityGate => ({
    label: "Unit available", state: active(unit) ? "pass" : "fail",
    reason: active(unit) ? "Unit is active." : `Unit is ${signals.unitStates.get(unit) ?? "unknown"}; paused, archived, or killed units cannot act.`,
  });
  const costs = ["Local artifacts only; no sender, spend, transaction, signature, test, submission, or publication."];
  const unknownCosts = ["Owner research and review time", "Future buyer acquisition and support cost"];
  const marketFresh = market ? freshness(market.observedAt, FRESH_MARKET_HOURS * 3_600_000, now) : "missing";
  const marketEvidence: PipelineEvidence = {
    label: "Public market snapshot", source: market?.source ?? "CoinGecko public endpoint", observedAt: market?.observedAt ?? null,
    ageSeconds: ageSeconds(market?.observedAt ?? null, now), freshness: marketFresh,
    fact: market ? `${market.rows.length} quote(s) read from an allowlisted public source. Quotes are market context, not token-launch intelligence, buyer demand, safety, legal status, or expected return.` : "No current allowlisted public crypto market snapshot was obtained.",
  };
  const dataBuyer = receiptEvidence("data", signals, now);
  const dataConflict = signals.receiptConflicts.has("data");
  const dataMarketGate: OpportunityGate = {
    label: "Fresh public crypto evidence", state: marketFresh === "fresh" ? "pass" : marketFresh === "conflicting" ? "fail" : "unknown", reason: marketEvidence.fact,
  };
  const dataDemandGate: OpportunityGate = {
    label: "Verified Data buyer evidence", state: dataBuyer.freshness === "fresh" ? "pass" : dataBuyer.freshness === "conflicting" ? "fail" : "unknown", reason: dataBuyer.fact,
  };
  const dataEligible = active("data") && !dataConflict && dataBuyer.freshness === "fresh" && marketFresh === "fresh";
  const dataStatus: OpportunityVerdict = !active("data") || dataConflict ? "ineligible" : dataEligible ? "eligible" : "insufficient_data";
  const dataOpportunity = baseOpportunity({
    runId, unitId: "data", offerKey: "crypto-intelligence-brief",
    buyerHypothesis: "Crypto researchers seeking concise, source-linked market and protocol observations with explicit unknowns.",
    offerHypothesis: "Prepare a local sample brief from fresh public crypto observations; validate a buyer before proposing any new endpoint or price.",
    pricingHypothesis: "Unvalidated. Existing public API routes and prices remain unchanged.",
    knownCosts: [...costs, "Allowlisted public reads; no paid data source or model inference."],
    unknownCosts: [...unknownCosts, "Monitoring, customer support, and source reliability"],
    evidence: [dataBuyer, marketEvidence], status: dataStatus,
    statusReason: dataStatus === "eligible" ? "Fresh public observations and independently reviewed external demand support one local sample/update brief." : dataStatus === "ineligible" ? "The Data unit is unavailable or its own receipt evidence conflicts." : "A fresh public observation and independently reviewed external Data receipt are both required; API meter activity and owner tests are not customer demand.",
    ownerInputNeeded: dataEligible ? ["Review scope and factual limits before considering a separately approved offer."] : ["Validate a real buyer for a source-linked crypto report; do not infer demand from calls or market quotes.", "Keep observations separate from safety, legal, and return claims."],
    policyGates: [inactiveGate("data"), dataDemandGate, dataMarketGate,
      { label: "No route or price change", state: "pass", reason: "This pipeline only produces a local artifact; catalog and routes are untouched." },
      { label: "Evidence limits", state: "pass", reason: "Quotes do not establish token safety, legal status, liquidity, or expected performance." }],
    rankFactors: { timeToCashDays: null, deliveryReadiness: marketFresh === "fresh" ? 55 : 15, repeatability: dataBuyer.freshness === "fresh" ? "some_receipts_payer_unknown" : "unproven", effortHours: null, knownCosts: "low", risk: "medium" },
  });

  const bountyFresh = bounty ? freshness(bounty.observedAt, FRESH_MARKET_HOURS * 3_600_000, now) : "missing";
  const securityListings = bounty?.tasks.filter((task) => task.securityRelevant) ?? [];
  const listingEvidence: PipelineEvidence = {
    label: "Current bounty listings", source: bounty?.source ?? "TaskBounty public task API", observedAt: bounty?.observedAt ?? null,
    ageSeconds: ageSeconds(bounty?.observedAt ?? null, now), freshness: bountyFresh,
    fact: bounty ? `${bounty.tasks.length} current listing(s), ${securityListings.length} marked security-related by explicit title/category text. Discovery only; verify full scope and terms manually.` : "The allowlisted public bounty listing source was unavailable; no listing is inferred.",
  };
  const scopeEvidence: PipelineEvidence = {
    label: "Authorized scopes", source: "local security authorization register", observedAt: signals.security.active ? now.toISOString() : null,
    ageSeconds: signals.security.active ? 0 : null, freshness: signals.security.active ? "fresh" : signals.security.expired ? "stale" : "missing",
    fact: signals.security.active ? `${signals.security.active} unexpired authorization record(s) are registered; every lead still needs an exact program, URL, permitted method, and out-of-scope check.` : signals.security.expired ? `No unexpired scope is available; ${signals.security.expired} registration(s) have expired.` : "No active, unexpired target scope is registered.",
  };
  const authFor = (task: BountyListing) => signals.authorizedScopes.some((scope) =>
    scope.program.trim().toLowerCase() === "taskbounty" && scope.inScope.includes(task.url) && !scope.outOfScope.includes(task.url) && scope.methods.includes("read-only-recon"));
  const expiredAuthFor = (task: BountyListing) => signals.expiredScopes.some((scope) =>
    scope.program.trim().toLowerCase() === "taskbounty" && scope.inScope.includes(task.url) && !scope.outOfScope.includes(task.url) && scope.methods.includes("read-only-recon"));
  const conflictsWithOutOfScope = (task: BountyListing) => signals.authorizedScopes.some((scope) =>
    scope.program.trim().toLowerCase() === "taskbounty" && scope.outOfScope.includes(task.url));
  const security: RevenueOpportunity[] = [];
  if (!securityListings.length) {
    const unitActive = active("security");
    const noTaskReward: PipelineEvidence = {
      label: "Source-listed reward", source: bounty?.source ?? "TaskBounty public task API", observedAt: null, ageSeconds: null, freshness: "missing",
      fact: bounty ? "No current security-relevant listing has an explicit positive reward amount on the scanned board." : "Current public reward listings are unavailable; do not infer a bounty or payout.",
    };
    security.push(baseOpportunity({
      runId, unitId: "security", offerKey: "authorized-security-triage",
      buyerHypothesis: "A security program owner with a current paid scope and a valid reporting process.",
      offerHypothesis: "Identify a current security lead, then prepare local notes only inside exact, unexpired written authorization.",
      pricingHypothesis: "No reward estimate without a current source-listed amount and full manually reviewed terms.",
      knownCosts: [...costs, "No target access, testing, submission, or disclosure occurs in a scan."],
      unknownCosts: ["Analysis and remediation-validation time", "Program eligibility, KYC, PoC, and settlement requirements", "No bounty is guaranteed"],
      evidence: [listingEvidence, noTaskReward, scopeEvidence], status: unitActive ? "insufficient_data" : "ineligible",
      statusReason: !unitActive ? "The Authorized Security unit is unavailable." : bounty ? "No current security-specific paid listing was found; no work or reward is inferred." : "The current public listing feed is unavailable; stale leads are not reused.",
      ownerInputNeeded: [bounty ? "Review the public listing feed and only register scopes explicitly authorized by the program owner." : "Review feed availability manually; do not use a stale listing."],
      policyGates: [inactiveGate("security"), { label: "Current security listing", state: "unknown", reason: listingEvidence.fact }, { label: "Exact written authorization", state: signals.security.active ? "unknown" : "fail", reason: scopeEvidence.fact }, { label: "No external testing or submission", state: "pass", reason: "The scan reads public listings only and creates no external submission." }],
      rankFactors: { timeToCashDays: null, deliveryReadiness: signals.security.active ? 25 : 5, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "high" },
    }));
  } else {
    for (const task of securityListings) {
      const exactAuth = authFor(task);
      const outOfScopeConflict = conflictsWithOutOfScope(task);
      const activeListing = task.status === "open" && bountyFresh === "fresh";
      const explicitPaidTerms = task.bountyCents !== null && task.bountyCents > 0 && activeListing;
      const taskFreshness: EvidenceFreshness = task.status === "conflicting" || bountyFresh === "conflicting" ? "conflicting" : explicitPaidTerms ? "fresh" : task.status === "open" ? (bountyFresh === "stale" ? "stale" : "missing") : "stale";
      const reward: PipelineEvidence = {
        label: "Source-listed reward", source: bounty?.source ?? "TaskBounty public task API", observedAt: bounty?.observedAt ?? null,
        ageSeconds: ageSeconds(bounty?.observedAt ?? null, now), freshness: taskFreshness,
        fact: task.bountyCents === null || task.bountyCents <= 0 ? "No parseable positive reward amount is listed; no payout estimate is made." : `Source lists ${task.bountyCents} bounty_cents. This is not expected or guaranteed revenue; currency, conditions, KYC, and full terms require manual review.`,
      };
      const scopeState: EvidenceFreshness = outOfScopeConflict ? "conflicting" : exactAuth ? "fresh" : expiredAuthFor(task) ? "stale" : "missing";
      const authEvidence: PipelineEvidence = { ...scopeEvidence, freshness: scopeState, fact: outOfScopeConflict ? "An active registration marks this URL out of scope; conflicting records block it." : exactAuth ? "An active, unexpired authorization exactly lists this URL and permits read-only reconnaissance; the scan does not access the target." : expiredAuthFor(task) ? "A matching authorization has expired." : "No exact, active authorization for this URL and method exists; public discovery does not grant scope." };
      const unitActive = active("security");
      const eligible = unitActive && activeListing && explicitPaidTerms && exactAuth && !outOfScopeConflict;
      const status: OpportunityVerdict = !unitActive || task.status !== "open" || outOfScopeConflict || (activeListing && !exactAuth) ? "ineligible" : eligible ? "eligible" : "insufficient_data";
      const listedReward = task.bountyCents === null ? null : `${task.bountyCents} bounty_cents (source-reported; verify currency, conditions, and eligibility)`;
      const statusReason = eligible ? "Fresh open listing, explicit positive source-listed reward, and exact unexpired read-only authorization support one local triage artifact; manual eligibility review remains required." : outOfScopeConflict ? "An active out-of-scope registration conflicts with this URL." : !exactAuth ? "No exact unexpired authorization exists; a bounty listing never grants scope." : "Listing, reward, or unit evidence is stale or incomplete; skip until independently reviewed.";
      security.push({
        ...baseOpportunity({
          runId, unitId: "security", offerKey: `authorized-bounty-${sha256(task.id).slice(0, 16)}`,
          buyerHypothesis: `The security program owner responsible for “${task.title}”.`,
          offerHypothesis: `Prepare a local triage checklist for “${task.title}”; do not access or test the target in this run.`,
          pricingHypothesis: listedReward ? `${listedReward}; verify full eligibility and terms directly before any work.` : "No explicit source-listed reward; do not estimate a payout.",
          knownCosts: [...costs, "No target access, test, submission, or disclosure."],
          unknownCosts: ["Owner analysis and validation time", "KYC, report criteria, currency, and settlement conditions", "Payment is not guaranteed"],
          evidence: [listingEvidence, reward, authEvidence], status, statusReason,
          ownerInputNeeded: eligible ? ["Manually review the full scope and eligibility before any authorized research; this is only a local preparation note."] : [exactAuth ? "Confirm listing status, reward, and full terms remain current." : "Register an exact, unexpired authorization for this URL and method before target-specific work."],
          policyGates: [inactiveGate("security"), { label: "Current open listing", state: activeListing ? "pass" : "unknown", reason: listingEvidence.fact }, { label: "Positive listed reward", state: explicitPaidTerms ? "pass" : "unknown", reason: reward.fact }, { label: "Exact unexpired authorization", state: exactAuth && !outOfScopeConflict ? "pass" : "fail", reason: authEvidence.fact }, { label: "Submission disabled", state: "pass", reason: "Only a local checklist can be created; no reporting connector is called." }],
          rankFactors: { timeToCashDays: null, deliveryReadiness: eligible ? 70 : 10, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "high" },
        }),
        supportingDetails: { taskId: task.id, title: task.title, url: task.url, listedReward },
      });
    }
  }
  return rankRevenueOpportunities([dataOpportunity, ...security].filter((item) => OPPORTUNITY_UNIT_IDS.includes(item.unitId as "data" | "security")));
}

/* Archived V1 opportunity synthesis remains below only to keep old code auditable during migration. */
function legacyCreateOpportunities(runId: string, now: Date, signals: RevenueSignals & { receiptConflict: boolean; meter: { latestAt: string | null; calls30d: number; successes30d: number } }, market: MarketObservation | null, bounty: BountyBoardObservation | null): RevenueOpportunity[] {
  const marketFresh = market ? freshness(market.observedAt, FRESH_MARKET_HOURS * 3_600_000, now) : "missing";
  const marketFact = market
    ? `${market.rows.length} asset quote(s) were read from the allowlisted public source. This is market context, not buyer demand, a token audit, or an expected return.`
    : "No current allowlisted crypto market snapshot was obtained.";
  const marketEvidence: PipelineEvidence = { label: "Public market snapshot", source: market?.source ?? "CoinGecko public endpoint", observedAt: market?.observedAt ?? null, ageSeconds: ageSeconds(market?.observedAt ?? null, now), freshness: marketFresh, fact: marketFact };
  const bountyFresh = bounty ? freshness(bounty.observedAt, FRESH_MARKET_HOURS * 3_600_000, now) : "missing";
  const securityListings = bounty?.tasks.filter((task) => task.securityRelevant) ?? [];
  const listingEvidence: PipelineEvidence = {
    label: "Current bounty listings", source: bounty?.source ?? "TaskBounty public task API", observedAt: bounty?.observedAt ?? null,
    ageSeconds: ageSeconds(bounty?.observedAt ?? null, now), freshness: bountyFresh,
    fact: bounty ? `${bounty.tasks.length} current task listing(s), ${securityListings.length} security-related by explicit title/category text. This feed is discovery only; verify the full task page before relying on it.` : "The allowlisted public bounty listing source was unavailable; no listing was inferred.",
  };
  const receipt = (unit: UnitId) => receiptEvidence(unit, signals, now);
  const meterFreshness = freshness(signals.meter.latestAt, 30 * 86_400_000, now);
  const meterEvidence: PipelineEvidence = {
    label: "API meter", source: "local operational meter", observedAt: signals.meter.latestAt, ageSeconds: ageSeconds(signals.meter.latestAt, now), freshness: signals.meter.latestAt ? meterFreshness : "missing",
    fact: `${signals.meter.calls30d} requests and ${signals.meter.successes30d} successful responses in 30 days; activity is not customers, settlement, or revenue.`,
  };
  const scopeEvidence: PipelineEvidence = {
    label: "Authorized scopes", source: "local security authorization register", observedAt: signals.security.active ? now.toISOString() : null, ageSeconds: signals.security.active ? 0 : null,
    freshness: signals.security.active ? "fresh" : signals.security.expired ? "stale" : "missing",
    fact: signals.security.active ? `${signals.security.active} unexpired authorization record(s) are active; latest expiry ${signals.security.latestExpiry}. Each candidate still requires an exact program, URL, method, and out-of-scope check.` : signals.security.expired ? `No active, unexpired target scope is available; ${signals.security.expired} registration(s) have expired.` : "No active, unexpired target scope is registered.",
  };
  const active = (unit: UnitId) => signals.unitStates.get(unit) === "active";
  const inactiveGate = (unit: UnitId): OpportunityGate => ({ label: "Unit available", state: active(unit) ? "pass" : "fail", reason: active(unit) ? "Unit is active." : `Unit is ${signals.unitStates.get(unit) ?? "unknown"}; paused or killed units cannot act.` });
  const buyerGate = (evidence: PipelineEvidence): OpportunityGate => ({ label: "Verified paid demand", state: evidence.freshness === "fresh" ? "pass" : evidence.freshness === "conflicting" ? "fail" : "unknown", reason: evidence.fact });
  const marketGate: OpportunityGate = { label: "Fresh source evidence", state: marketFresh === "fresh" && market?.rows.some((row) => row.change24h !== null) ? "pass" : marketFresh === "conflicting" ? "fail" : "unknown", reason: marketFact };
  const commonCosts = ["No external sender, paid inference, ad spend, transaction, or marketplace fee is authorized."];
  const unknownDeliveryCosts = ["Owner research and review time", "Future buyer acquisition and support cost"];
  const externalFor = (unit: UnitId) => (signals.externalReceipts.get(unit) ?? []).filter((row) => freshness(row.at, FRESH_RECEIPT_DAYS * 86_400_000, now) === "fresh" && freshness(row.reviewedAt, FRESH_RECEIPT_DAYS * 86_400_000, now) === "fresh");
  const hasValidatedDataOffer = () => active("data") && !signals.receiptConflict && externalFor("data").length > 0 && marketGate.state === "pass";
  const hasValidatedPaymentOffer = () => active("payments") && !signals.receiptConflict && externalFor("payments").length > 0 && signals.meter.successes30d > 0;
  const hasValidatedSecurityOffer = () => active("security") && !signals.receiptConflict && externalFor("security").length > 0;
  const validatedOfferEvidence = (): PipelineEvidence => {
    const validatedUnits: UnitId[] = [
      ...(hasValidatedDataOffer() ? ["data" as const] : []),
      ...(hasValidatedSecurityOffer() ? ["security" as const] : []),
      ...(hasValidatedPaymentOffer() ? ["payments" as const] : []),
    ];
    for (const unit of validatedUnits) {
      const verified = externalFor(unit)[0];
      if (verified) return { label: "Buyer receipts", source: "local receipt review", observedAt: verified.at, ageSeconds: ageSeconds(verified.at, now), freshness: freshness(verified.at, FRESH_RECEIPT_DAYS * 86_400_000, now), fact: `A recent independently reviewed receipt is attributed to the validated ${unit} offer; unit/source readiness gates also pass, and unique payer count is not stored.` };
    }
    return receiptEvidence("growth", signals, now);
  };
  const customerRepeatability = (unit: UnitId): OpportunityRankFactors["repeatability"] => (signals.externalReceipts.get(unit)?.length ?? 0) > 0 ? "some_receipts_payer_unknown" : "unproven";
  const result: RevenueOpportunity[] = [];

  // Payments: an existing Base rail. Count settled external receipts separately from the API meter.
  {
    const buyer = receipt("payments");
    const eligible = active("payments") && buyer.freshness === "fresh" && signals.meter.successes30d > 0;
    const status: OpportunityVerdict = !active("payments") ? "ineligible" : signals.receiptConflict ? "ineligible" : eligible ? "eligible" : "insufficient_data";
    result.push(baseOpportunity({ runId, unitId: "payments", offerKey: "base-x402-settlement-review", buyerHypothesis: "Existing independent Base x402 buyers who need a reliable, reconciled paid-call service.", offerHypothesis: "Keep current routes and prices; improve local settlement evidence and separate external receipts from request meters.", pricingHypothesis: "Existing catalog prices remain unchanged; no new price or route proposal in this run.", knownCosts: [...commonCosts, "Current service has existing public API and seller infrastructure."], unknownCosts: [...unknownDeliveryCosts, "Provider/facilitator costs by verified external customer"], evidence: [buyer, meterEvidence], status, statusReason: status === "eligible" ? "Fresh verified buyer settlement plus recent service activity supports one local reconciliation brief." : status === "ineligible" ? "A policy or evidence-conflict gate blocks this unit." : "Fresh independently verified external receipt evidence for the payments unit is required; successful calls alone are operational evidence.", ownerInputNeeded: status === "eligible" ? ["Confirm the next delivery/reconciliation question; no public route or price change is proposed."] : ["Classify and locally verify any genuinely external customer receipt; owner-test transfers remain excluded."], policyGates: [inactiveGate("payments"), buyerGate(buyer), { label: "Existing public catalog unchanged", state: "pass", reason: "This pipeline does not add, remove, or reprice an API route." }, { label: "Meter/revenue separation", state: "pass", reason: "Successful API calls are not counted as customer receipts." }], rankFactors: { timeToCashDays: null, deliveryReadiness: 85, repeatability: customerRepeatability("payments"), effortHours: null, knownCosts: "unknown", risk: "low" } }));
  }

  // Data: a source-linked market brief built only from the existing public read path; demand must be proven separately.
  {
    const buyer = receipt("data");
    const currentDemand = externalFor("data").length > 0;
    const eligible = active("data") && currentDemand && marketGate.state === "pass" && !signals.receiptConflict;
    const status: OpportunityVerdict = !active("data") ? "ineligible" : signals.receiptConflict ? "ineligible" : eligible ? "eligible" : "insufficient_data";
    result.push(baseOpportunity({ runId, unitId: "data", offerKey: "crypto-market-intelligence-brief", buyerHypothesis: "Researchers and token-market participants who value compact, source-linked observations with explicit unknowns.", offerHypothesis: "A local sample brief from existing public crypto observations; no new endpoint until buyers validate demand.", pricingHypothesis: "Validate willingness to pay before proposing a price; current catalog and routes stay unchanged.", knownCosts: [...commonCosts, "Allowlisted public price snapshot; no model or paid data provider."], unknownCosts: [...unknownDeliveryCosts, "Buyer acquisition, source monitoring, and support burden"], evidence: [buyer, marketEvidence], status, statusReason: status === "eligible" ? "Fresh public source evidence and recent independently verified external demand support a local sample/update brief." : status === "ineligible" ? "A policy or evidence-conflict gate blocks this unit." : "Need a fresh public source snapshot and independently verified external customer demand attributable to Data; owner tests and meter activity are insufficient.", ownerInputNeeded: status === "eligible" ? ["Review report scope, limitations, and delivery effort before any offer is published."] : ["Validate a real buyer for a source-linked report; do not infer demand from the existing API meter.", "Keep factual observations separate from safety, legal, or return claims."], policyGates: [inactiveGate("data"), buyerGate(buyer), marketGate, { label: "No unsupported token claims", state: "pass", reason: "Price observations cannot establish token safety, legal status, or expected return." }, { label: "No new public route", state: "pass", reason: "A validated demand signal is required before changing the API catalog." }], rankFactors: { timeToCashDays: null, deliveryReadiness: marketFresh === "fresh" ? 65 : 20, repeatability: customerRepeatability("data"), effortHours: null, knownCosts: "low", risk: "medium" } }));
  }

  // Security: current listings are leads, not authorization. Only an exact live scope match can unlock a local triage brief.
  {
    const buyer = receipt("security");
    const hasAuth = signals.security.active > 0;
    const noTaskTerms: PipelineEvidence = { label: "Source-listed reward", source: bounty?.source ?? "TaskBounty public task API", observedAt: null, ageSeconds: null, freshness: "missing", fact: bounty ? "No current security-relevant listing has an explicit positive reward amount on the scanned board." : "Current TaskBounty reward listings are unavailable; do not infer a bounty or reward." };
    const termsFor = (task: BountyListing): PipelineEvidence => ({
      label: "Source-listed reward", source: bounty?.source ?? "TaskBounty public task API", observedAt: bounty?.observedAt ?? null,
      ageSeconds: ageSeconds(bounty?.observedAt ?? null, now), freshness: task.status === "conflicting" || bountyFresh === "conflicting" ? "conflicting" : bountyFresh === "fresh" && task.status === "open" && task.bountyCents !== null && task.bountyCents > 0 ? "fresh" : task.status === "open" ? "missing" : "stale",
      fact: task.bountyCents === null ? "The current listing has no parseable explicit bounty_cents amount; no payout estimate is made." : `TaskBounty lists ${task.bountyCents} bounty_cents for this task. This source-listed amount is context, not expected revenue or a guaranteed payment; currency and full terms require manual review.`,
    });
    const authFor = (task: BountyListing) => signals.authorizedScopes.some((scope) =>
      scope.program.trim().toLowerCase() === "taskbounty" &&
      scope.inScope.includes(task.url) && !scope.outOfScope.includes(task.url) &&
      scope.methods.includes("read-only-recon"),
    );
    const expiredAuthFor = (task: BountyListing) => signals.expiredScopes.some((scope) => scope.program.trim().toLowerCase() === "taskbounty" && scope.inScope.includes(task.url) && !scope.outOfScope.includes(task.url) && scope.methods.includes("read-only-recon"));
    const conflictsWithOutOfScope = (task: BountyListing) => signals.authorizedScopes.some((scope) => scope.program.trim().toLowerCase() === "taskbounty" && scope.outOfScope.includes(task.url));
    if (!securityListings.length) {
        const status: OpportunityVerdict = !active("security") ? "ineligible" : signals.receiptConflict ? "ineligible" : "insufficient_data";
      const reason = !bounty ? "The current allowlisted bounty feed is unavailable; no tasks or paid terms are inferred." : "No current security-relevant paid listing was found on the scanned board; general code tasks are not security opportunities.";
      result.push(baseOpportunity({ runId, unitId: "security", offerKey: "authorized-bounty-triage", buyerHypothesis: "A verified security-program owner seeking a finding within exact written scope.", offerHypothesis: "Scan current bounty leads, then prepare only local triage notes inside a matching, unexpired authorization.", pricingHypothesis: "No amount or expected payout until current terms are explicit and manually confirmed.", knownCosts: [...commonCosts, "No target access, testing, submission, or disclosure occurs in the scheduled scan."], unknownCosts: ["Research and remediation-validation time", "Program-specific eligibility and KYC", "No bounty is guaranteed"], evidence: [listingEvidence, noTaskTerms, scopeEvidence, buyer], status, statusReason: reason, ownerInputNeeded: bounty ? ["Wait for or identify a current security-specific paid listing; general code tasks remain in the dormant Freelance lane."] : ["Review feed availability manually; no stale listing is reused."], policyGates: [inactiveGate("security"), { label: "Current security listing", state: "unknown", reason }, { label: "Authorization register", state: "unknown", reason: hasAuth ? "No current listing exists to compare with the active authorization records." : scopeEvidence.fact }, { label: "No external testing/submission", state: "pass", reason: "The scan reads only the public listing API and creates no external submission." }], rankFactors: { timeToCashDays: null, deliveryReadiness: hasAuth ? 35 : 5, repeatability: customerRepeatability("security"), effortHours: null, knownCosts: "unknown", risk: "high" } }));
    } else {
      for (const task of securityListings) {
        const paidTerms = termsFor(task);
        const exactAuth = authFor(task);
        const activeListing = task.status === "open" && bountyFresh === "fresh";
        const explicitPaidTerms = paidTerms.freshness === "fresh";
        const outOfScopeConflict = conflictsWithOutOfScope(task);
        const status: OpportunityVerdict = !active("security") ? "ineligible" : signals.receiptConflict || task.status !== "open" || outOfScopeConflict ? "ineligible" : exactAuth && activeListing && explicitPaidTerms ? "eligible" : activeListing && !exactAuth ? "ineligible" : "insufficient_data";
        const listedReward = task.bountyCents === null ? null : `${task.bountyCents} bounty_cents (source-reported; verify currency, conditions, and eligibility)`;
        const authEvidence: PipelineEvidence = { ...scopeEvidence, freshness: outOfScopeConflict ? "conflicting" : exactAuth ? "fresh" : expiredAuthFor(task) ? "stale" : "missing", fact: outOfScopeConflict ? "At least one active TaskBounty authorization explicitly marks this task URL out of scope; conflicting registrations block the listing." : exactAuth ? "An active, unexpired TaskBounty authorization exactly lists this task URL and permits read-only reconnaissance; no target access is performed by this scan." : expiredAuthFor(task) ? "A matching TaskBounty authorization has expired." : "No active, unexpired TaskBounty authorization exactly lists this task URL with read-only reconnaissance permitted." };
        const statusReason = status === "eligible" ? "A fresh open listing with a source-listed positive reward and exact unexpired read-only authorization supports one local triage brief; full eligibility and payout terms still require manual review, and no testing or submission occurs." : status === "ineligible" ? outOfScopeConflict ? "At least one active TaskBounty authorization explicitly excludes this URL; conflicting scope records block the listing." : exactAuth ? "The security unit, listing, or receipt evidence is blocked by a policy gate." : "Current listing is not covered by exact active authorization; discovery never grants scope." : "Listing age/status or source-listed reward evidence is missing or stale; skip until independently reviewed.";
        result.push({ ...baseOpportunity({ runId, unitId: "security", offerKey: `authorized-bounty-${sha256(task.id).slice(0, 16)}`, buyerHypothesis: `TaskBounty funder for the listed security task “${task.title}”.`, offerHypothesis: `Prepare a local triage checklist for “${task.title}”; do not access or test the target from this run.`, pricingHypothesis: listedReward ? `${listedReward}; verify full eligibility and terms directly before any work.` : "No explicit payout is present; do not estimate a reward.", knownCosts: [...commonCosts, "No target access, testing, submission, or disclosure occurs in this scheduled scan."], unknownCosts: ["Owner analysis and validation time", "KYC, report criteria, and settlement conditions", "Payment is not guaranteed"], evidence: [listingEvidence, paidTerms, authEvidence], status, statusReason, ownerInputNeeded: status === "eligible" ? ["Manually review full scope, eligibility, and tests before choosing any code work; this artifact is only a local preparation note."] : [exactAuth ? "Confirm the task remains open and the source-listed reward/full terms are current." : "Register an exact, unexpired scope containing this task URL and read-only reconnaissance permission before any target-specific work."], policyGates: [inactiveGate("security"), { label: "Current security listing", state: activeListing ? "pass" : "unknown", reason: task.status === "open" ? listingEvidence.fact : "Task status is not explicitly open." }, { label: "Source-listed reward", state: explicitPaidTerms ? "pass" : "unknown", reason: paidTerms.fact }, { label: "Exact unexpired authorization", state: exactAuth && !outOfScopeConflict ? "pass" : "fail", reason: authEvidence.fact }, { label: "Submission and disclosure disabled", state: "pass", reason: "Only a local triage brief may be created; no external report connector is invoked." }], rankFactors: { timeToCashDays: null, deliveryReadiness: exactAuth && explicitPaidTerms && !outOfScopeConflict ? 75 : 10, repeatability: customerRepeatability("security"), effortHours: null, knownCosts: "unknown", risk: "high" } }), supportingDetails: { taskId: task.id, title: task.title, url: task.url, listedReward } });
      }
    }
  }

  // Markets: prospective signals are a paper-research input, never an earnings lane.
  result.push(baseOpportunity({ runId, unitId: "markets", offerKey: "paper-launch-signal-research", buyerHypothesis: "Potential readers of carefully bounded market observations; demand is unvalidated.", offerHypothesis: "Use market observations to evaluate a paper-only strategy with realistic costs; never book paper P&L as revenue.", pricingHypothesis: "No commercial offer or price until a separate information product has verified buyers.", knownCosts: [...commonCosts, "No trade, wallet, allowance, position, or accounting entry."], unknownCosts: ["Data quality and monitoring cost", "Realistic execution assumptions remain unproven"], evidence: [marketEvidence, receipt("markets")], status: "ineligible", statusReason: "Paper trading is not an operating-revenue plan, and no market edge or buyer demand is established.", ownerInputNeeded: ["Continue paper observation only; any live pilot requires separate evidence thresholds and authorization."], policyGates: [inactiveGate("markets"), { label: "Paper-only policy", state: "pass", reason: "No market order, wallet signing, position, or live connector is available." }, marketGate], rankFactors: { timeToCashDays: null, deliveryReadiness: 15, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "high" } }));

  // Growth may prepare a local campaign only after another offer has verified demand.
  {
    const validatedOffer = hasValidatedDataOffer() || hasValidatedPaymentOffer() || hasValidatedSecurityOffer();
    const buyer = validatedOfferEvidence();
    const status: OpportunityVerdict = !active("growth") ? "ineligible" : signals.receiptConflict ? "ineligible" : validatedOffer ? "eligible" : "insufficient_data";
    result.push(baseOpportunity({ runId, unitId: "growth", offerKey: "evidence-led-offer-draft", buyerHypothesis: "Prospective customers for a separately validated Data or Security offer.", offerHypothesis: "Prepare one restrained local campaign draft from verified buyer and delivery evidence; publishing and outreach remain off.", pricingHypothesis: "Use only owner-approved offer terms; no new price is created by this scan.", knownCosts: [...commonCosts, "Draft remains local; no ad spend or outbound activity."], unknownCosts: ["Owner editing time", "Conversion and support costs"], evidence: [buyer], status, statusReason: status === "eligible" ? "At least one related offer has verified recent customer evidence, so a local draft can be prepared." : status === "ineligible" ? "A policy or evidence-conflict gate blocks this unit." : "Growth has no standalone validated paid offer to promote; campaign activity stays off.", ownerInputNeeded: status === "eligible" ? ["Review any draft locally; publication and direct outreach are disabled."] : ["Validate a buyer and delivery path for Data or authorized Security before drafting a campaign."], policyGates: [inactiveGate("growth"), buyerGate(buyer), { label: "Local draft only", state: "pass", reason: "No publishing, messaging, outreach, or advertising connector is invoked." }], rankFactors: { timeToCashDays: null, deliveryReadiness: validatedOffer ? 60 : 10, repeatability: "unproven", effortHours: null, knownCosts: "low", risk: "low" } }));
  }

  // Labs is the time-box mechanism, not a substitute for buyer evidence.
  {
    const buyer = validatedOfferEvidence();
    const validatedOffer = hasValidatedDataOffer() || hasValidatedPaymentOffer() || hasValidatedSecurityOffer();
    const status: OpportunityVerdict = !active("labs") ? "ineligible" : signals.receiptConflict ? "ineligible" : validatedOffer ? "eligible" : "insufficient_data";
    result.push(baseOpportunity({ runId, unitId: "labs", offerKey: "time-boxed-offer-validation", buyerHypothesis: "A narrowly defined buyer segment for one validated crypto-intelligence or authorized-security offer.", offerHypothesis: "Write a local time-boxed experiment brief with a falsifiable buyer-validation criterion; no purchase or outbound test.", pricingHypothesis: "Price is an owner research question; do not infer it from meters, bounty maxima, or model estimates.", knownCosts: [...commonCosts, "No paid acquisition or external outreach."], unknownCosts: ["Owner time and any later approved distribution cost"], evidence: [buyer], status, statusReason: status === "eligible" ? "Recent independent receipt evidence provides a basis for a local next experiment brief." : status === "ineligible" ? "A policy or evidence-conflict gate blocks this unit." : "A time-boxed offer test requires at least one verified customer signal and a buyer hypothesis.", ownerInputNeeded: status === "eligible" ? ["Set the experiment window and stop condition before work begins."] : ["Confirm an actual buyer/problem before spending time on another offer test."], policyGates: [inactiveGate("labs"), buyerGate(buyer), { label: "No acquisition spend", state: "pass", reason: "The experiment stays local until separately authorized." }], rankFactors: { timeToCashDays: null, deliveryReadiness: validatedOffer ? 55 : 10, repeatability: "unproven", effortHours: null, knownCosts: "low", risk: "low" } }));
  }

  // Existing work workflows remain the source of truth; this unit is dormant for new marketplace acquisition.
  result.push(baseOpportunity({ runId, unitId: "freelance", offerKey: "qualified-inbound-only", buyerHypothesis: "A qualified inbound buyer with a defined, human-reviewed scope.", offerHypothesis: "Handle qualified inbound work through the existing Work workflow; generic marketplace bids and automatic proposals remain dormant.", pricingHypothesis: "Quote only after human scoping; no marketplace price or package is being tested.", knownCosts: [...commonCosts, "No marketplace spend, Connects, or automatic proposal."], unknownCosts: ["Human scoping, delivery, and support effort"], evidence: [receipt("freelance")], status: "ineligible", statusReason: "Generic marketplace acquisition is intentionally dormant; existing jobs and proposals remain in their separate workflow.", ownerInputNeeded: ["Revisit only for qualified inbound work or a separately authorized offer test."], policyGates: [inactiveGate("freelance"), { label: "No automatic proposal", state: "pass", reason: "The pipeline does not create or submit a freelance job or proposal." }], rankFactors: { timeToCashDays: null, deliveryReadiness: 20, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "medium" } }));

  // Treasury's information path is conditional on a validated buyer; yield remains read-only and cannot fund or earn.
  {
    const buyer = receipt("treasury");
    const status: OpportunityVerdict = !active("treasury") ? "ineligible" : signals.receiptConflict ? "ineligible" : buyer.freshness === "fresh" ? "eligible" : "insufficient_data";
    const statusReason = status === "eligible" ? "A recent independently verified Treasury buyer receipt supports one local read-only information brief; the treasury funding gate and all fund movement remain disabled." : status === "ineligible" ? "A unit policy or evidence-conflict gate blocks this opportunity." : "No fresh verified buyer for read-only reserve/yield information is recorded; the existing treasury funding gate remains independent and unchanged.";
    result.push(baseOpportunity({ runId, unitId: "treasury", offerKey: "read-only-reserve-brief", buyerHypothesis: "A buyer seeking transparent, source-linked reserve or yield information.", offerHypothesis: "Offer read-only information only after validating a buyer; no deposits, yield earnings, or customer-fund management.", pricingHypothesis: "Unknown until a distinct information buyer is validated; existing treasury quote route remains unchanged.", knownCosts: [...commonCosts, "No funds are moved and no yield is earned."], unknownCosts: ["Source reliability, review time, and buyer support"], evidence: [buyer], status, statusReason, ownerInputNeeded: status === "eligible" ? ["Review factual scope and keep any reserve/yield brief separate from advice, deposits, or customer-fund management."] : ["Validate demand for read-only information; do not treat a displayed APY as an earning or deposit instruction."], policyGates: [inactiveGate("treasury"), buyerGate(buyer), { label: "Read-only treasury", state: "pass", reason: "No deposit, withdrawal, or customer-fund management capability is called." }], rankFactors: { timeToCashDays: null, deliveryReadiness: status === "eligible" ? 35 : 20, repeatability: customerRepeatability("treasury"), effortHours: null, knownCosts: "unknown", risk: "high" } }));
  }

  // Kernel is shared infrastructure, not a standalone product in the absence of buyer evidence.
  result.push(baseOpportunity({ runId, unitId: "kernel", offerKey: "shared-control-plane", buyerHypothesis: "No standalone buyer hypothesis is presently recorded.", offerHypothesis: "Maintain evidence, accounting, locks, and policy as shared company infrastructure.", pricingHypothesis: "No standalone price or sales offer.", knownCosts: [...commonCosts, "No separate sales activity is performed."], unknownCosts: ["Ongoing internal maintenance time"], evidence: [receipt("kernel")], status: "ineligible", statusReason: "Shared Kernel remains enabling infrastructure until a distinct buyer and product are evidenced.", ownerInputNeeded: ["No sales action; preserve shared control-plane function."], policyGates: [inactiveGate("kernel"), { label: "No standalone sale", state: "pass", reason: "No offer is created without buyer evidence." }], rankFactors: { timeToCashDays: null, deliveryReadiness: 15, repeatability: "unproven", effortHours: null, knownCosts: "unknown", risk: "low" } }));

  return result;
}

function compareRank(a: RevenueOpportunity, b: RevenueOpportunity): number {
  const statusOrder: Record<OpportunityVerdict, number> = { eligible: 0, insufficient_data: 1, ineligible: 2 };
  if (statusOrder[a.status] !== statusOrder[b.status]) return statusOrder[a.status] - statusOrder[b.status];
  const nullableAsc = (left: number | null, right: number | null) => left === null ? right === null ? 0 : 1 : right === null ? -1 : left - right;
  let result = nullableAsc(a.rankFactors.timeToCashDays, b.rankFactors.timeToCashDays);
  if (result) return result;
  result = b.rankFactors.deliveryReadiness - a.rankFactors.deliveryReadiness;
  if (result) return result;
  const repeat = { proven: 0, some_receipts_payer_unknown: 1, unproven: 2 };
  result = repeat[a.rankFactors.repeatability] - repeat[b.rankFactors.repeatability];
  if (result) return result;
  result = nullableAsc(a.rankFactors.effortHours, b.rankFactors.effortHours);
  if (result) return result;
  const costs = { low: 0, medium: 1, high: 2, unknown: 3 };
  result = costs[a.rankFactors.knownCosts] - costs[b.rankFactors.knownCosts];
  if (result) return result;
  const risk = { low: 0, medium: 1, high: 2 };
  result = risk[a.rankFactors.risk] - risk[b.rankFactors.risk];
  return result || a.offerKey.localeCompare(b.offerKey);
}

export function rankRevenueOpportunities(opportunities: RevenueOpportunity[]): RevenueOpportunity[] {
  return [...opportunities].sort(compareRank);
}

function getExisting(db: Database.Database, runKey: string): RevenuePipelineRun | undefined {
  return readRunByKey(db, runKey);
}

function reserveRun(db: Database.Database, run: RevenuePipelineRun): RevenuePipelineRun {
  withWriteTransaction(() => db.prepare("INSERT OR IGNORE INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES (?,?,?,?,?,?)")
    .run(RUNS, run.runKey, "local:revenue-pipeline-crypto-security-v2", Date.parse(run.startedAt), JSON.stringify(run), run.startedAt));
  const reserved = getExisting(db, run.runKey);
  if (!reserved) throw new Error("revenue pipeline idempotency reservation was not persisted");
  return reserved;
}

function updateRun(db: Database.Database, run: RevenuePipelineRun): void {
  withWriteTransaction(() => {
    db.prepare("UPDATE import_records SET payload_json=?, imported_at=? WHERE collection=? AND source_id=?").run(JSON.stringify(run), run.completedAt ?? run.startedAt, RUNS, run.runKey);
  });
}

function insertOpportunity(db: Database.Database, opportunity: RevenueOpportunity, index: number, at: string): void {
  withWriteTransaction(() => {
    db.prepare("INSERT OR IGNORE INTO import_records(collection,source_id,source_file,source_index,payload_json,imported_at) VALUES (?,?,?,?,?,?)")
      .run(OPPORTUNITIES, opportunity.id, "local:revenue-pipeline-crypto-security-v2", index, JSON.stringify(opportunity), at);
  });
}

function normalizeRunKey(key: string): { key: string; day: string } {
  if (!/^(?:scheduled:\d{4}-\d{2}-\d{2}|manual:[A-Za-z0-9:_-]{1,120})$/.test(key)) throw new Error("revenue pipeline idempotency key is invalid");
  const day = key.startsWith("scheduled:") ? key.slice("scheduled:".length) : revenuePipelineDayKey();
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new Error("revenue pipeline scheduled day is invalid");
  return { key, day };
}

/** Audited local scan. Its idempotency reservation is durable before any source read or artifact write. */
export async function runRevenuePipeline(runKey: string, dependencies: PipelineDependencies = {}): Promise<RevenuePipelineRun> {
  const { key, day } = normalizeRunKey(runKey);
  const db = getDatabase();
  const nowFn = dependencies.now ?? (() => new Date());
  const started = nowFn();
  const existing = getExisting(db, key);
  if (existing) return existing;
  let lock: JobLock;
  try { lock = acquireJobLock(LOCK_NAME, 14 * 60_000, `revenue-pipeline-${randomUUID()}`); }
  catch {
    const raced = getExisting(db, key);
    if (raced) return raced;
    const skippedAt = nowFn().toISOString();
    const contention: RevenuePipelineRun = {
      id: `revenue-run-${randomUUID()}`, runKey: key, scope: "crypto-security-v2", timezone: ZONE, scheduledDay: day, status: "skipped", startedAt: skippedAt, completedAt: skippedAt,
      inputSha256: null, policyVerdict: "skip", reason: "Another local pipeline run held the database lock; this idempotency key is reserved without source reads or artifact work.", selectedOpportunityId: null, artifact: null, opportunityCount: 0, model: null, externalEffects: FALSE_EFFECTS,
    };
    return reserveRun(db, contention);
  }

  const run: RevenuePipelineRun = {
    id: `revenue-run-${randomUUID()}`, runKey: key, scope: "crypto-security-v2", timezone: ZONE, scheduledDay: day, status: "running", startedAt: started.toISOString(), completedAt: null,
    inputSha256: null, policyVerdict: "skip", reason: "Scan reserved; evidence collection has not completed.", selectedOpportunityId: null, artifact: null, opportunityCount: 0, model: null, externalEffects: FALSE_EFFECTS,
  };
  try {
    const reservation = reserveRun(db, run);
    if (reservation.id !== run.id) return reservation;

    let market: MarketObservation | null = null;
    let marketError = "";
    try { market = await (dependencies.marketReader ?? defaultMarketReader)(started); }
    catch (error) { marketError = safeRunError(error); }
    let bounty: BountyBoardObservation | null = null;
    let bountyError = "";
    const bountyReader = dependencies.bountyReader ?? (process.env.NODE_ENV === "test" ? async () => null : defaultBountyReader);
    try { bounty = await bountyReader(started); }
    catch (error) { bountyError = safeRunError(error); }
    const signals = readSignals(db, started);
    const opportunities = createFocusedOpportunities(run.id, started, signals, market, bounty);
    const input = {
      schemaVersion: "revenue-pipeline-input-crypto-security-v2", scope: OPPORTUNITY_UNIT_IDS, runKey: key, capturedAt: started.toISOString(),
      market: market ? { snapshotId: market.snapshotId, sha256: market.sha256, observedAt: market.observedAt, source: market.source, sourceUrl: market.sourceUrl ?? null, rows: market.rows } : { unavailable: true, reason: marketError || "source read failed" },
      bounty: bounty ? { snapshotId: bounty.snapshotId, sha256: bounty.sha256, observedAt: bounty.observedAt, source: bounty.source, sourceUrl: bounty.sourceUrl ?? null, tasks: bounty.tasks } : { unavailable: true, reason: bountyError || "source read unavailable" },
      signals: {
        unitStates: [...signals.unitStates.entries()].sort(([a], [b]) => a.localeCompare(b)),
        externalReceipts: [...signals.externalReceipts.entries()].map(([unit, rows]) => [unit, rows.map((row) => ({ at: row.at, reviewedAt: row.reviewedAt, refHash: sha256(row.ref) }))]).sort(([a], [b]) => String(a).localeCompare(String(b))),
        receiptConflicts: [...signals.receiptConflicts].sort(),
        security: signals.security,
      },
      opportunities,
    };
    run.inputSha256 = sha256(JSON.stringify(input));
    run.opportunityCount = opportunities.length;
    for (const [index, opportunity] of opportunities.entries()) insertOpportunity(db, opportunity, index, run.startedAt);

    const selected = opportunities.find((opportunity) => opportunity.status === "eligible");
    if (!selected) {
      run.status = "skipped";
      run.reason = "No fresh, authorized, evidence-backed opportunity has a sufficiently credible paid path. No next-action artifact was created.";
      run.policyVerdict = "skip";
      run.completedAt = nowFn().toISOString();
      updateRun(db, run);
      return run;
    }

    const finalCheckAt = nowFn();
    const finalSignals = readSignals(db, finalCheckAt);
    const currentSelection = createFocusedOpportunities(run.id, finalCheckAt, finalSignals, market, bounty).find((opportunity) => opportunity.id === selected.id);
    if (!currentSelection || currentSelection.status !== "eligible") throw new Error("selected opportunity evidence or authorization changed before local artifact creation");
    if (getUnitState(selected.unitId).status !== "active") throw new Error("selected unit became paused or unavailable before local artifact creation");
    const artifactBody = {
      schemaVersion: "revenue-next-action-crypto-security-v2",
      createdAt: nowFn().toISOString(),
      runId: run.id,
      opportunity: {
        unitId: selected.unitId, offerKey: selected.offerKey, buyerHypothesis: selected.buyerHypothesis,
        offerHypothesis: selected.offerHypothesis, statusReason: selected.statusReason,
        evidence: selected.evidence, ownerInputNeeded: selected.ownerInputNeeded, policyGates: selected.policyGates,
        supportingDetails: selected.supportingDetails ?? null,
        disclaimer: "Local planning artifact only. Not revenue, an expected payout, a published offer, or authorization for external action.",
      },
      supportingPublicEvidence: selected.unitId === "data" && market ? {
        kind: "crypto-market-observations",
        source: market.source,
        sourceUrl: market.sourceUrl ?? null,
        observedAt: market.observedAt,
        rows: market.rows,
        interpretationLimits: ["Observed quote fields only; not an assessment of token safety, legal status, liquidity, or expected return."],
      } : selected.unitId === "security" && selected.supportingDetails ? {
        kind: "public-bounty-listing",
        source: bounty?.source ?? "TaskBounty public task API",
        sourceUrl: bounty?.sourceUrl ?? null,
        observedAt: bounty?.observedAt ?? null,
        listing: selected.supportingDetails,
        interpretationLimits: ["Source-listed context only; verify full scope, eligibility, currency, KYC, PoC, and payment terms manually."],
      } : null,
      constraints: FALSE_EFFECTS,
    };
    const artifact = (dependencies.artifact ?? createArtifact)(selected.unitId, "revenue-next-action", JSON.stringify(artifactBody, null, 2), "revenue-next-action-crypto-security-v2", { runKey: key, offerKey: selected.offerKey });
    const receipt = { id: artifact.id, kind: artifact.kind, sha256: artifact.sha256, createdAt: artifact.createdAt };
    selected.artifactRefs = [receipt];
    // Store the same opportunity snapshot with its artifact receipt; this does not touch the accounting ledger.
    insertOpportunity(db, selected, opportunities.indexOf(selected), run.startedAt);
    withWriteTransaction(() => db.prepare("UPDATE import_records SET payload_json=? WHERE collection=? AND source_id=?").run(JSON.stringify(selected), OPPORTUNITIES, selected.id));
    run.status = "completed";
    run.reason = "One eligible local next-action artifact was created; external and financial actions remained disabled.";
    run.policyVerdict = "eligible";
    run.selectedOpportunityId = selected.id;
    run.artifact = receipt;
    run.completedAt = nowFn().toISOString();
    updateRun(db, run);
    return run;
  } catch (error) {
    run.status = "failed";
    run.reason = `Local scan failed: ${safeRunError(error)}`;
    run.policyVerdict = "skip";
    run.completedAt = nowFn().toISOString();
    try { updateRun(db, run); } catch { /* retain the original failure */ }
    return run;
  } finally {
    releaseJobLock(lock);
  }
}

/** In-process timer. Disabled unless the operator explicitly sets the existing app's flag to 1. */
export function startRevenuePipelineScheduler(options: { enabled?: boolean; run?: typeof runRevenuePipeline; now?: () => Date; log?: (message: string) => void } = {}): { enabled: boolean; stop: () => void } {
  const enabled = options.enabled ?? process.env.REVENUE_PIPELINE_SCHEDULE_ENABLED === "1";
  if (!enabled) return { enabled: false, stop: () => {} };
  const run = options.run ?? runRevenuePipeline;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((message: string) => console.log(`[revenue-pipeline] ${message}`));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => {
    if (stopped) return;
    const current = now();
    const at = nextRevenuePipelineAt(current);
    timer = setTimeout(async () => {
      const day = revenuePipelineDayKey(now());
      try {
        const result = await run(`scheduled:${day}`);
        log(`${day} ${result.status} opportunities=${result.opportunityCount} verdict=${result.policyVerdict}`);
      } catch (error) {
        log(`${day} skipped (${safeRunError(error)})`);
      } finally { schedule(); }
    }, Math.max(1_000, at.getTime() - current.getTime()));
    timer.unref?.();
  };
  schedule();
  return { enabled: true, stop: () => { stopped = true; if (timer) clearTimeout(timer); } };
}

export function listRevenuePipelineRuns(db: Database.Database = getDatabase(), limit = 10): RevenuePipelineRun[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("revenue pipeline run limit must be 1–50");
  const rows = db.prepare("SELECT payload_json FROM import_records WHERE collection=? ORDER BY imported_at DESC, source_index DESC LIMIT ?").all(RUNS, limit) as { payload_json: string }[];
  return rows.map((row) => parseRun(row.payload_json));
}

export function latestRevenuePipelineOpportunities(db: Database.Database = getDatabase()): RevenueOpportunity[] {
  const latest = listRevenuePipelineRuns(db, 1)[0];
  if (!latest) return [];
  return rankRevenueOpportunities(readLatestOpportunities(db, latest.id));
}

/** Sanitized private-workspace projection. No raw target scopes, artifact paths, meter amounts, or arbitrary source payloads. */
export function revenuePipelineOverview(db: Database.Database = getDatabase(), now = new Date()) {
  const runs = listRevenuePipelineRuns(db, 10);
  const latestRun = runs[0] ?? null;
  const opportunities = latestRevenuePipelineOpportunities(db).map((item, index) => ({
    unitId: item.unitId,
    offerKey: item.offerKey,
    buyerHypothesis: item.buyerHypothesis.slice(0, 240),
    offerHypothesis: item.offerHypothesis.slice(0, 320),
    evidence: item.evidence.slice(0, 5).map(({ label, source, observedAt, ageSeconds: age, freshness: state, fact }) => ({ label: label.slice(0, 80), source: source.slice(0, 100), observedAt, ageSeconds: age, freshness: state, fact: fact.slice(0, 360) })),
    freshness: item.freshness,
    pricingHypothesis: item.pricingHypothesis.slice(0, 260),
    knownCosts: item.knownCosts.slice(0, 5).map((value) => value.slice(0, 180)),
    unknownCosts: item.unknownCosts.slice(0, 5).map((value) => value.slice(0, 180)),
    status: item.status,
    statusReason: item.statusReason.slice(0, 360),
    ownerInputNeeded: item.ownerInputNeeded.slice(0, 4).map((value) => value.slice(0, 240)),
    policyGates: item.policyGates.slice(0, 6).map(({ label, state, reason }) => ({ label: label.slice(0, 100), state, reason: reason.slice(0, 320) })),
    rankFactors: item.rankFactors,
    rank: index + 1,
    artifactAvailable: item.artifactRefs.length > 0,
  }));
  const publicRun = (run: RevenuePipelineRun) => ({
    status: run.status === "running" && now.getTime() - Date.parse(run.startedAt) > 15 * 60_000 ? "interrupted" : run.status,
    timezone: run.timezone,
    scheduledDay: run.scheduledDay,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    inputSha256: run.inputSha256,
    policyVerdict: run.policyVerdict,
    reason: run.reason.slice(0, 400),
    opportunityCount: run.opportunityCount,
    selectedUnitId: run.selectedOpportunityId ? run.selectedOpportunityId.split(":")[1] ?? null : null,
    artifactCreated: Boolean(run.artifact),
    modelUsed: false,
  });
  return {
    enabled: process.env.REVENUE_PIPELINE_SCHEDULE_ENABLED === "1",
    timezone: ZONE,
    schedule: "Daily at 09:00 Europe/Amsterdam; persisted date key and database lock; local artifacts only.",
    latestRun: latestRun ? publicRun(latestRun) : null,
    opportunities,
    recentRuns: runs.map(publicRun),
    scope: ["data", "security"],
    legacyV1: {
      readOnly: true,
      runs: (db.prepare("SELECT COUNT(*) AS count FROM import_records WHERE collection=?").get(LEGACY_RUNS) as { count: number }).count,
      opportunities: (db.prepare("SELECT COUNT(*) AS count FROM import_records WHERE collection=?").get(LEGACY_OPPORTUNITIES) as { count: number }).count,
    },
    accountingSeparation: "The focused Crypto Intelligence and Authorized Security hypotheses are distinct from historical pipeline rows, API meters, bounty context, paper P&L, and reconciled earnings. No estimate here is recognized revenue.",
    externalEffects: FALSE_EFFECTS,
  };
}
