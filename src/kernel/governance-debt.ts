import type Database from "better-sqlite3";
import { listUnitReviews } from "./portfolio-reviews.js";
import type { UnitId, UnitStatus } from "./types.js";

type DebtKind = "overdue_outcome" | "review_due" | "follow_up" | "unreviewed";

export interface GovernanceDebtItem {
  unitId: UnitId;
  unitName: string;
  unitStatus: UnitStatus;
  kind: DebtKind;
  period: string | null;
  dueAt: string | null;
  daysOverdue: number | null;
}

/** Read-only, minimized attention queue. Historical open milestones are not
 * hidden merely because a newer review exists for the same unit. */
export function governanceDebtSnapshot(db: Database.Database, asOf = new Date()) {
  if (!Number.isFinite(asOf.getTime())) throw new Error("governance debt as-of date is invalid");
  return db.transaction(() => {
    const units = db.prepare("SELECT id, name, status FROM units ORDER BY id").all() as { id: UnitId; name: string; status: UnitStatus }[];
    const reviews = listUnitReviews(undefined, db);
    const byUnit = new Map(units.map((unit) => [unit.id, unit]));
    const latest = new Map<UnitId, (typeof reviews)[number]>();
    for (const review of reviews) if (!latest.has(review.unitId)) latest.set(review.unitId, review);
    const dayMs = 86_400_000;
    const overdue = reviews.filter((review) => !review.outcome && Date.parse(review.nextReviewAt) <= asOf.getTime())
      .map((review): GovernanceDebtItem => {
        const unit = byUnit.get(review.unitId)!;
        return {
          unitId: review.unitId, unitName: unit.name, unitStatus: unit.status,
          kind: "overdue_outcome", period: review.period, dueAt: review.nextReviewAt,
          daysOverdue: Math.floor((asOf.getTime() - Date.parse(review.nextReviewAt)) / dayMs),
        };
      });
    const followUps = units.flatMap((unit): GovernanceDebtItem[] => {
      const review = latest.get(unit.id);
      if (review?.outcome?.outcome !== "missed" && review?.outcome?.outcome !== "superseded") return [];
      return [{ unitId: unit.id, unitName: unit.name, unitStatus: unit.status, kind: "follow_up", period: review.period, dueAt: null, daysOverdue: null }];
    });
    const dueReviews = units.flatMap((unit): GovernanceDebtItem[] => {
      const review = latest.get(unit.id);
      if (!review || review.outcome?.outcome !== "achieved" || Date.parse(review.nextReviewAt) > asOf.getTime()) return [];
      return [{
        unitId: unit.id, unitName: unit.name, unitStatus: unit.status,
        kind: "review_due", period: review.period, dueAt: review.nextReviewAt,
        daysOverdue: Math.floor((asOf.getTime() - Date.parse(review.nextReviewAt)) / dayMs),
      }];
    });
    const unreviewed = units.filter((unit) => !latest.has(unit.id)).map((unit): GovernanceDebtItem => ({
      unitId: unit.id, unitName: unit.name, unitStatus: unit.status,
      kind: "unreviewed", period: null, dueAt: null, daysOverdue: null,
    }));
    const items = [...overdue, ...dueReviews, ...followUps, ...unreviewed].sort((a, b) => {
      const priority: Record<DebtKind, number> = { overdue_outcome: 0, review_due: 1, follow_up: 2, unreviewed: 3 };
      return priority[a.kind] - priority[b.kind]
        || (a.dueAt ?? "").localeCompare(b.dueAt ?? "")
        || a.unitName.localeCompare(b.unitName)
        || (a.period ?? "").localeCompare(b.period ?? "");
    });
    return {
      asOf: asOf.toISOString(),
      counts: { overdueOutcomes: overdue.length, dueReviews: dueReviews.length, followUps: followUps.length, unreviewedUnits: unreviewed.length },
      total: items.length,
      items,
    };
  }).deferred();
}

export function governanceDebt(db: Database.Database, asOf = new Date(), limit = 20) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("governance debt limit must be from 1 to 100");
  const snapshot = governanceDebtSnapshot(db, asOf);
  return { ...snapshot, items: snapshot.items.slice(0, limit) };
}
