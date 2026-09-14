import type { FreelanceJob } from "./types.js";

/** Derive operator work from a snapshot. Never execute the suggested actions. */
export function freelanceNext(jobs: FreelanceJob[], now = new Date()) {
  if (!Number.isFinite(now.getTime())) throw new Error("invalid queue time");
  return jobs.filter(job => job.status !== "closed").map(job => {
    let action: string;
    switch (job.status) {
      case "lead": action = "qualify scope and buyer"; break;
      case "qualified": action = "prepare proposal for human review"; break;
      case "proposal": action = "await buyer acceptance"; break;
      case "accepted": action = "start agreed work"; break;
      case "in_progress": action = "complete work and attach deliverable references"; break;
      case "review": action = job.reviewStatus === "approved" ? "prepare reviewed delivery for approval to send" : job.reviewStatus === "changes_requested" ? "revise deliverables and request fresh review" : "obtain human review of current deliverables"; break;
      case "delivered": action = "confirm payment with public evidence"; break;
      case "paid": action = job.reconciliationStatus === "reconciled" ? "close reconciled job" : "reconcile confirmed payment"; break;
      default: action = "inspect unsupported job state";
    }
    const due = job.dueAt ? Date.parse(job.dueAt) : NaN;
    const deliveryOpen = ["accepted", "in_progress", "review"].includes(job.status);
    const overdue = deliveryOpen && Number.isFinite(due) && due < now.getTime();
    return { id: job.id, status: job.status, action, overdue, dueAt: Number.isFinite(due) ? new Date(due).toISOString() : null, amountMicros: job.amountMicros, currency: job.currency };
  }).sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999") || a.id.localeCompare(b.id));
}
