import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { getDatabase } from "./kernel/database.js";
import { governanceDebt } from "./kernel/governance-debt.js";
import { listUnitReviews, PORTFOLIO_DECISIONS, recordReviewOutcome, recordUnitReview, REVIEW_OUTCOMES, type PortfolioDecision, type ReviewOutcomeStatus } from "./kernel/portfolio-reviews.js";
import { portfolioOverview } from "./kernel/portfolio.js";
import { assertUnitId } from "./kernel/units.js";

const args = process.argv.slice(2);

function usage(): never {
  throw new Error("usage: npm run portfolio -- debt | brief [unit] | list [unit] | review <unit> <decision> --period YYYY-QN --thesis <text> --milestone <text> --rationale <text> --next-review <ISO date> --write-mode --confirm | outcome <review-id> <achieved|missed|superseded> --note <text> [--evidence <ref> ...] --write-mode --confirm");
}

function option(name: string): string {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

function options(name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] !== name) continue;
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
    values.push(value);
  }
  return values;
}

function validateFlags(allowed: readonly string[]): void {
  const valueFlags = new Set(["--period", "--thesis", "--milestone", "--rationale", "--next-review", "--note", "--evidence"]);
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (!value.startsWith("--")) continue;
    if (!allowed.includes(value)) throw new Error(`unknown option: ${value}`);
    if (valueFlags.has(value)) index++;
  }
}

function positionalArgs(): string[] {
  const valueFlags = new Set(["--period", "--thesis", "--milestone", "--rationale", "--next-review", "--note", "--evidence"]);
  const result: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (valueFlags.has(value)) {
      index++;
      continue;
    }
    if (!value.startsWith("--")) result.push(value);
  }
  return result;
}

try {
  assertRuntimeDatabaseReady();
  const command = args[0];
  if (command === "debt") {
    if (args.length !== 1) usage();
    const debt = governanceDebt(getDatabase());
    console.log(`overdue_outcomes=${debt.counts.overdueOutcomes} due_reviews=${debt.counts.dueReviews} follow_up=${debt.counts.followUps} unreviewed=${debt.counts.unreviewedUnits} total=${debt.total}`);
    for (const item of debt.items) console.log(`${item.kind} unit=${item.unitId} status=${item.unitStatus}${item.period ? ` period=${item.period}` : ""}${item.dueAt ? ` due=${item.dueAt} days_overdue=${item.daysOverdue}` : ""}`);
    if (debt.total > debt.items.length) console.log(`showing first ${debt.items.length}; review the private workspace or unit history for the remainder`);
  } else if (command === "brief") {
    if (args.length > 2 || args.some((value) => value.startsWith("--"))) usage();
    const unit = args[1] ? assertUnitId(args[1]) : undefined;
    const briefs = portfolioOverview(getDatabase()).decisionBriefs.filter((brief) => !unit || brief.unitId === unit);
    for (const brief of briefs) {
      console.log(`${brief.unitName} (${brief.unitId}) · ${brief.prompt.replace(/_/g, " ")} · ${brief.status}`);
      console.log(`  Why: ${brief.reason}`);
      console.log(`  Budget: ${brief.budget ? `${brief.budget.spentUsdc} / ${brief.budget.envelopeUsdc} USDC recorded / planning envelope` : "No planning envelope"}`);
      console.log(`  Since review: ${brief.sinceReview ? `${brief.sinceReview.period}; ${Object.entries(brief.sinceReview.delta).map(([key, value]) => `${key} ${value >= 0 ? "+" : ""}${value}`).join(", ")}` : "No prior review baseline"}`);
      console.log(`  Milestone: ${brief.currentMilestone ? `${brief.currentMilestone.description} · ${brief.currentMilestone.outcome ?? "open"} · review by ${brief.currentMilestone.nextReviewAt}` : "Not recorded"}`);
      for (const item of brief.proofFor) console.log(`  For: ${item}`);
      for (const item of brief.proofAgainst) console.log(`  Caution: ${item}`);
      for (const item of brief.missingEvidence) console.log(`  Missing: ${item}`);
      console.log("  Owner decision: record a quarterly review locally with npm run portfolio -- review ... --write-mode --confirm");
    }
  } else if (command === "list") {
    if (args.length > 2 || args.some((value) => value.startsWith("--"))) usage();
    const reviews = listUnitReviews(args[1]);
    if (!reviews.length) console.log("(no portfolio reviews)");
    for (const review of reviews) console.log(`${review.createdAt} ${review.id} ${review.unitId} ${review.period} decision=${review.decision} next=${review.nextReviewAt} outcome=${review.outcome?.outcome ?? "open"}\n  milestone: ${review.milestone}`);
  } else if (command === "review") {
    validateFlags(["--period", "--thesis", "--milestone", "--rationale", "--next-review", "--write-mode", "--confirm"]);
    const positionals = positionalArgs();
    const unitId = positionals[1];
    const decision = positionals[2] as PortfolioDecision;
    if (positionals.length !== 3 || positionals[0] !== "review" || !unitId || !PORTFOLIO_DECISIONS.includes(decision)) usage();
    if (!args.includes("--write-mode")) throw new Error("portfolio reviews require --write-mode");
    if (!args.includes("--confirm")) throw new Error("portfolio reviews require --confirm");
    const review = recordUnitReview({
      unitId,
      decision,
      period: option("--period"),
      thesis: option("--thesis"),
      milestone: option("--milestone"),
      rationale: option("--rationale"),
      nextReviewAt: option("--next-review"),
    });
    console.log(`recorded ${review.unitId} ${review.period} decision=${review.decision} next=${review.nextReviewAt}`);
  } else if (command === "outcome") {
    validateFlags(["--note", "--evidence", "--write-mode", "--confirm"]);
    const positionals = positionalArgs();
    const reviewId = positionals[1];
    const outcome = positionals[2] as ReviewOutcomeStatus;
    if (positionals.length !== 3 || positionals[0] !== "outcome" || !reviewId || !REVIEW_OUTCOMES.includes(outcome)) usage();
    if (!args.includes("--write-mode")) throw new Error("review outcomes require --write-mode");
    if (!args.includes("--confirm")) throw new Error("review outcomes require --confirm");
    const recorded = recordReviewOutcome(reviewId, outcome, option("--note"), options("--evidence"));
    console.log(`recorded outcome review=${recorded.reviewId} outcome=${recorded.outcome} evidence=${recorded.evidenceRefs.length}`);
  } else {
    usage();
  }
} catch (error) {
  console.error("portfolio command failed:", safeErrorMessage(error));
  process.exit(1);
}
