import type Database from "better-sqlite3";
import type { UnitId, UnitStatus } from "./types.js";
import { latestUnitReviews } from "./portfolio-reviews.js";
import { governanceDebt } from "./governance-debt.js";
import { decisionBriefs } from "./decision-briefs.js";
import { receiptClassificationSummary } from "./receipt-classifications.js";
import { effortSnapshot } from "./effort.js";

const MICROS = 1_000_000n;

const ROLE_BY_UNIT: Record<UnitId, "platform" | "core" | "venture" | "optionality"> = {
  kernel: "platform",
  payments: "core",
  data: "core",
  freelance: "core",
  growth: "venture",
  security: "venture",
  markets: "optionality",
  treasury: "platform",
  labs: "venture",
};

function decimal(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / MICROS}.${(absolute % MICROS).toString().padStart(6, "0")}`;
}

function percentage(numerator: bigint, denominator: bigint): number | null {
  if (denominator <= 0n) return null;
  return Number((numerator * 10_000n) / denominator) / 100;
}

export interface PortfolioScorecard {
  unitId: UnitId;
  name: string;
  status: UnitStatus;
  role: "platform" | "core" | "venture" | "optionality";
  signal: "maintain" | "compound" | "validate" | "explore" | "hold";
  rationale: string;
  externalCustomerRecords?: number;
  evidence: {
    earnRecords: number;
    completedProposals: number;
    activeArtifacts: number;
    openWork: number;
    successfulRequests: number;
  };
  review: null | {
    period: string;
    decision: string;
    milestone: string;
    thesis: string;
    nextReviewAt: string;
    state: "due" | "scheduled" | "achieved" | "missed" | "superseded";
    outcome: null | {
      status: "achieved" | "missed" | "superseded";
      note: string;
      evidenceCount: number;
      recordedAt: string;
    };
  };
}

/**
 * Read-only management accounting. Currencies remain separate and unit budgets
 * are planning envelopes, never authorization to spend or execute.
 */
export function portfolioOverview(db: Database.Database, asOf = new Date()) {
  return db.transaction(() => {
    const units = db.prepare("SELECT id, name, status, budget_micros FROM units ORDER BY id").safeIntegers().all() as {
      id: UnitId; name: string; status: UnitStatus; budget_micros: bigint;
    }[];
    const spends = new Map<string, bigint>();
    for (const row of db.prepare("SELECT unit, COALESCE(SUM(amount_micros), 0) AS micros FROM spends GROUP BY unit").safeIntegers().all() as { unit: string; micros: bigint }[]) {
      spends.set(row.unit, row.micros);
    }

    const totalEnvelope = units.reduce((sum, unit) => sum + unit.budget_micros, 0n);
    const envelopes = units
      .filter((unit) => unit.budget_micros > 0n || (spends.get(unit.id) ?? 0n) > 0n)
      .map((unit) => {
        const spent = spends.get(unit.id) ?? 0n;
        return {
          unitId: unit.id,
          name: unit.name,
          envelopeUsdc: decimal(unit.budget_micros),
          portfolioSharePct: percentage(unit.budget_micros, totalEnvelope) ?? 0,
          spentUsdc: decimal(spent),
          utilizationPct: percentage(spent, unit.budget_micros),
          remainingUsdc: decimal(unit.budget_micros - spent),
          overEnvelope: spent > unit.budget_micros,
        };
      })
      .sort((a, b) => b.portfolioSharePct - a.portfolioSharePct || a.name.localeCompare(b.name));

    const cash = db.prepare(`
      SELECT currency,
        COALESCE(SUM(CASE WHEN direction='debit' THEN amount_micros ELSE -amount_micros END), 0) AS balance
      FROM journal_lines WHERE account='cash' GROUP BY currency ORDER BY currency
    `).safeIntegers().all() as { currency: string; balance: bigint }[];

    const earningsBySource = db.prepare(`
      SELECT currency, source, COUNT(*) AS records, COALESCE(SUM(amount_micros), 0) AS micros
      FROM earns GROUP BY currency, source ORDER BY currency, micros DESC, source
    `).safeIntegers().all() as { currency: string; source: string; records: bigint; micros: bigint }[];
    const byCurrency = new Map<string, typeof earningsBySource>();
    for (const row of earningsBySource) byCurrency.set(row.currency, [...(byCurrency.get(row.currency) ?? []), row]);
    const concentration = [...byCurrency.entries()].map(([currency, rows]) => {
      const total = rows.reduce((sum, row) => sum + row.micros, 0n);
      const top = rows[0];
      const topSharePct = top ? percentage(top.micros, total) ?? 0 : 0;
      return {
        currency,
        totalRecorded: decimal(total),
        sourceCount: rows.length,
        topSource: top?.source ?? null,
        topSharePct,
        band: topSharePct >= 75 ? "concentrated" : topSharePct >= 50 ? "developing" : "diversified",
      };
    });

    const countMap = (sql: string): Map<string, number> => new Map(
      (db.prepare(sql).all() as { unit_id: string; count: number }[]).map((row) => [row.unit_id, row.count]),
    );
    const earnRecords = new Map((db.prepare("SELECT unit AS unit_id, COUNT(*) AS count FROM earns GROUP BY unit").all() as { unit_id: string; count: number }[]).map((row) => [row.unit_id, row.count]));
    const completedProposals = countMap("SELECT unit_id, COUNT(*) AS count FROM proposals WHERE status='completed' GROUP BY unit_id");
    const activeArtifacts = countMap("SELECT unit_id, COUNT(*) AS count FROM artifacts WHERE retention='active' GROUP BY unit_id");
    const openFreelance = (db.prepare("SELECT COUNT(*) AS count FROM freelance_jobs WHERE status <> 'closed'").get() as { count: number }).count;
    const successfulRequests = (db.prepare("SELECT COUNT(*) AS count FROM meter_events WHERE ok=1").get() as { count: number }).count;

    const latestReviews = latestUnitReviews(db);
    const effort = effortSnapshot(db, asOf);
    const effortByUnit = new Map(effort.units.map(row => [row.unitId, row]));
    const externalCounts = receiptClassificationSummary(db).externalCustomerRecordsByUnit;
    const scorecards: PortfolioScorecard[] = units.map((unit) => {
      const latestReview = latestReviews.get(unit.id);
      const evidence = {
        earnRecords: earnRecords.get(unit.id) ?? 0,
        completedProposals: completedProposals.get(unit.id) ?? 0,
        activeArtifacts: activeArtifacts.get(unit.id) ?? 0,
        openWork: unit.id === "freelance" ? openFreelance : 0,
        successfulRequests: unit.id === "payments" ? successfulRequests : 0,
      };
      const proofPoints = Object.values(evidence).reduce((sum, count) => sum + count, 0);
      let signal: PortfolioScorecard["signal"];
      let rationale: string;
      if (unit.status === "paused" || unit.status === "archived" || unit.status === "killed" || latestReview?.decision === "pause_candidate" || latestReview?.decision === "close_candidate" || latestReview?.outcome?.outcome === "missed" || latestReview?.outcome?.outcome === "superseded") {
        signal = "hold";
        rationale = unit.status === "archived"
          ? "This concept is archived; its records remain available, but it is outside the current crypto and authorized-security focus."
          : unit.status === "paused" || unit.status === "killed"
          ? `The unit is ${unit.status}; review the lifecycle decision before new work.`
          : latestReview?.outcome?.outcome === "missed" || latestReview?.outcome?.outcome === "superseded"
            ? `The latest milestone was ${latestReview.outcome.outcome}; record a fresh review before adding scope.`
            : `The latest owner review marked this unit as a ${(latestReview?.decision ?? "hold candidate").replace("_", " ")}; resolve that decision before adding scope.`;
      } else if ((externalCounts[unit.id] ?? 0) > 0) {
        signal = "compound";
        rationale = "Owner-reviewed external customer receipts exist; protect quality and test repeatability before adding scope.";
      } else if (proofPoints > 0) {
        signal = "validate";
        rationale = "Operating records exist without reviewed external customer receipts; owner tests and unclassified earnings do not establish paid demand.";
      } else if (ROLE_BY_UNIT[unit.id] === "platform") {
        signal = "maintain";
        rationale = "Shared infrastructure should stay reliable and proportionate to revenue-producing work.";
      } else {
        signal = "explore";
        rationale = "No operating proof points are recorded yet; keep the next experiment narrow and reversible.";
      }
      const review: PortfolioScorecard["review"] = latestReview ? {
        period: latestReview.period,
        decision: latestReview.decision,
        thesis: latestReview.thesis,
        milestone: latestReview.milestone,
        nextReviewAt: latestReview.nextReviewAt,
        state: latestReview.outcome?.outcome ?? (Date.parse(latestReview.nextReviewAt) <= asOf.getTime() ? "due" : "scheduled"),
        outcome: latestReview.outcome ? {
          status: latestReview.outcome.outcome,
          note: latestReview.outcome.note,
          evidenceCount: latestReview.outcome.evidenceRefs.length,
          recordedAt: latestReview.outcome.createdAt,
        } : null,
      } : null;
      return { unitId: unit.id, name: unit.name, status: unit.status, role: ROLE_BY_UNIT[unit.id], signal, rationale, evidence, review, externalCustomerRecords: externalCounts[unit.id] ?? 0 };
    });

    const briefs = decisionBriefs(scorecards, envelopes, latestReviews).map(brief => {
      const logged = effortByUnit.get(brief.unitId);
      return {
        ...brief,
        effort: { minutes: logged?.minutes ?? 0, entries: logged?.entries ?? 0, windowDays: effort.windowDays, since: effort.since, through: effort.through },
      };
    });

    return {
      capital: {
        cashBooks: cash.map((row) => ({ currency: row.currency, balance: decimal(row.balance) })),
        totalPlanningEnvelopeUsdc: decimal(totalEnvelope),
        envelopes,
        doctrine: [
          { name: "Preserve the base", rule: "Treat reserves as unavailable to experiments until the owner changes policy." },
          { name: "Proof before scale", rule: "Increase a unit envelope only after repeatable paid evidence, not traffic alone." },
          { name: "Small reversible bets", rule: "Time-box ventures with an invalidation condition and a capped paper budget." },
          { name: "No implied authority", rule: "An envelope is a planning ceiling; approvals and execution policy still govern every action." },
        ],
      },
      concentration,
      governanceDebt: governanceDebt(db, asOf),
      effort,
      scorecards,
      decisionBriefs: briefs,
    };
  }).deferred();
}
