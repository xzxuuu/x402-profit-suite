import type { GovernanceDebtItem } from "../kernel/governance-debt.js";

type Category = "overdue" | "reviews" | "decisions" | "next";
export interface AttentionItem {
  key: string; category: Category; source: "work" | "review" | "proposal";
  title: string; reason: string; unitId: string; unitStatus: string;
  dueAt: string | null; href: string;
}
type Work = { id: string; action: string; overdue: boolean; dueAt: string | null };
type Proposal = { id: string; unitId: string; status: string; expiresAt: string; actionType: string };
const validDate = (value: string | null): string | null => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

/** Deterministic read-only summary built from complete snapshots, never UI slices. */
export function attentionQueue(work: Work[], debt: GovernanceDebtItem[], proposals: Proposal[], units: { id: string; status: string }[], now = new Date()) {
  if (!Number.isFinite(now.getTime())) throw new Error("invalid attention time");
  const states = new Map(units.map(unit => [unit.id, unit.status]));
  const candidates: AttentionItem[] = work.map(job => ({
    key: `work:${job.id}`, category: job.overdue ? "overdue" : "next", source: "work",
    title: job.action, reason: job.overdue ? "Delivery deadline has passed." : "Next step for an open job.",
    unitId: "freelance", unitStatus: states.get("freelance") ?? "unknown", dueAt: validDate(job.dueAt), href: `#work/job/${encodeURIComponent(job.id)}`,
  }));
  for (const item of debt) candidates.push({
    key: `review:${item.unitId}:${item.period ?? "none"}:${item.kind}`,
    category: item.kind === "overdue_outcome" ? "overdue" : "reviews", source: "review",
    title: item.kind === "overdue_outcome" ? "Close overdue milestone" : item.kind === "unreviewed" ? "Record first review" : "Record next review",
    reason: `${item.unitName}${item.period ? ` · ${item.period}` : ""}: ${item.kind === "follow_up" ? "the last outcome needs follow-up." : item.kind === "unreviewed" ? "no owner review recorded." : "review obligation is due."}`,
    unitId: item.unitId, unitStatus: item.unitStatus, dueAt: validDate(item.dueAt), href: `#portfolio/unit/${encodeURIComponent(item.unitId)}`,
  });
  for (const proposal of proposals) {
    if (proposal.status !== "pending_approval") continue;
    const expires = validDate(proposal.expiresAt);
    candidates.push({ key: `proposal:${proposal.id}`, category: "decisions", source: "proposal",
      title: expires && Date.parse(expires) <= now.getTime() ? "Review expired proposal" : "Review pending proposal",
      reason: `${proposal.actionType.replace(/_/g, " ")}${expires && Date.parse(expires) <= now.getTime() ? ": approval window has expired." : ": owner decision required."}`,
      unitId: proposal.unitId, unitStatus: states.get(proposal.unitId) ?? "unknown", dueAt: expires, href: `#work/proposal/${encodeURIComponent(proposal.id)}` });
  }
  const rank: Record<Category, number> = { overdue: 0, reviews: 1, decisions: 2, next: 3 };
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const items = [...new Map(candidates.map(item => [item.key, item])).values()].sort((a, b) => rank[a.category] - rank[b.category] || compare(a.dueAt ?? "9999", b.dueAt ?? "9999") || compare(a.key, b.key));
  const counts = { overdue: 0, reviews: 0, decisions: 0, next: 0 };
  for (const item of items) counts[item.category]++;
  return { asOf: now.toISOString(), total: items.length, counts, items: items.slice(0, 8) };
}
