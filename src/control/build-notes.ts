export type BuildNote = {
  id: string;
  shippedAt: string;
  title: string;
  summary: string;
  commit: string;
  areas: string[];
};

const BUILD_NOTES: readonly BuildNote[] = [
  {
    id: "2026-09-20-production-dependency-hardening",
    shippedAt: "2026-09-20",
    title: "Production dependency boundary tightened",
    summary: "Updated Express within v4, limited the hosted payment page to its supported Base wallet flow, and moved legacy Solana wallet packages out of the runtime dependency set. Production dependency audit is clear; the full developer audit still has documented Solana tooling findings.",
    commit: "267152b",
    areas: ["security", "operations", "payments"],
  },
  {
    id: "2026-09-20-portfolio-effort-logging",
    shippedAt: "2026-09-20",
    title: "Owner time visible across portfolio units",
    summary: "Added an append-only local effort log with linked voids and idempotency. Portfolio briefs show owner-entered minutes by unit for a rolling 30-day window; hours remain separate from cost, productivity, and accounting.",
    commit: "53907d5",
    areas: ["portfolio", "operations", "workspace"],
  },
  {
    id: "2026-09-19-admin-unit-handoffs",
    shippedAt: "2026-09-19",
    title: "Unit review connected to supporting history",
    summary: "Added unit-specific Audit, Autonomy and Evidence bookmarks. Absent units stay selected within bounded history; refresh preserves the bookmark and browser Back returns to unit review.",
    commit: "97b317f",
    areas: ["workspace", "portfolio", "evidence"],
  },
  {
    id: "2026-09-19-admin-focused-views",
    shippedAt: "2026-09-19",
    title: "Focused dark-green operating room",
    summary: "Introduced a ranked attention queue, selected-unit reviews, Work queues, separate revenue books and sortable API meters. Added bounded Evidence filters and hash inspection, plus separate Audit and Autonomy history with explicit shadow-lane details. Remote access remains read-only.",
    commit: "881332b",
    areas: ["workspace", "revenue", "audit", "evidence"],
  },
  {
    id: "2026-09-14-public-company-private-admin",
    shippedAt: "2026-09-14",
    title: "Public company, focused operating room",
    summary: "Made the root a client and investor-facing company site, added a branded Cloudflare login handoff, and divided the private admin into six focused views behind exact origin path guards.",
    commit: "ffa2e6a",
    areas: ["brand", "workspace", "security"],
  },
  {
    id: "2026-09-14-minimal-workspace-overview",
    shippedAt: "2026-09-14",
    title: "Explicit workspace boundary",
    summary: "Reduced the private overview to a tested display-only projection, moved catalog synchronization out of GET handlers, and made access, write, payment, and financial-execution limits visible.",
    commit: "784e4b8",
    areas: ["workspace", "security", "operations"],
  },
  {
    id: "2026-09-14-evidence-library",
    shippedAt: "2026-09-14",
    title: "Data-minimized evidence library",
    summary: "Replaced full artifact records in the workspace overview with content-addressed summaries that omit paths, arbitrary metadata, contents, and internal IDs.",
    commit: "266cc34",
    areas: ["data", "workspace", "security"],
  },
  {
    id: "2026-09-14-audit-timeline",
    shippedAt: "2026-09-14",
    title: "Payload-free audit timeline",
    summary: "Added a bounded lifecycle timeline and read-only CLI without exposing event payloads, evidence references, idempotency keys, or internal identifiers.",
    commit: "d5de1df",
    areas: ["audit", "workspace", "security"],
  },
  {
    id: "2026-09-14-api-performance",
    shippedAt: "2026-09-14",
    title: "Catalog API performance",
    summary: "Added exact product-level request, completion, and metered-value cards while keeping probe activity and independently recorded earnings clearly separate.",
    commit: "bf4ba89",
    areas: ["payments", "workspace", "accounting"],
  },
  {
    id: "2026-09-14-versioned-build-notes",
    shippedAt: "2026-09-14",
    title: "Versioned build notes",
    summary: "Added one typed release journal for the private homepage and read-only CLI, with bounded entries, review guidance, and text-only rendering.",
    commit: "40a1c36",
    areas: ["operations", "workspace", "audit"],
  },
  {
    id: "2026-09-14-dark-workspace",
    shippedAt: "2026-09-14",
    title: "Dark forest workspace",
    summary: "Moved the private operator workspace to a dark green and warm ivory palette with verified desktop, mobile, and text contrast behavior.",
    commit: "59f34c3",
    areas: ["workspace", "accessibility"],
  },
  {
    id: "2026-09-14-single-domain",
    shippedAt: "2026-09-14",
    title: "One domain, two trust boundaries",
    summary: "Moved the public paid API beneath bh.dev/api while keeping the homepage and workspace data behind owner authentication.",
    commit: "46d1272",
    areas: ["ingress", "payments"],
  },
  {
    id: "2026-09-14-private-ingress",
    shippedAt: "2026-09-14",
    title: "Owner-authenticated remote workspace",
    summary: "Added Cloudflare Access JWT verification at the origin and kept the remote workspace strictly read-only.",
    commit: "7eda817",
    areas: ["security", "workspace"],
  },
  {
    id: "2026-09-14-human-workspace",
    shippedAt: "2026-09-14",
    title: "Human-readable operating room",
    summary: "Reworked the private console around earnings, next actions, decisions, and business units with responsive rendering and text-only data insertion.",
    commit: "23afba6",
    areas: ["workspace", "operations"],
  },
  {
    id: "2026-09-14-freelance-next",
    shippedAt: "2026-09-14",
    title: "Freelance next-action queue",
    summary: "Added deterministic suggestions for open freelance work, with overdue delivery work ordered first and no automatic communication or state changes.",
    commit: "0f146a6",
    areas: ["freelance", "workflow"],
  },
  {
    id: "2026-09-14-artifact-guards",
    shippedAt: "2026-09-14",
    title: "Reviewed artifact replacement guards",
    summary: "Made deliverable reference changes transactional, review-resetting, and unavailable after delivery while keeping artifact contents local.",
    commit: "dab61d5",
    areas: ["freelance", "audit"],
  },
  {
    id: "2026-09-14-payment-reconciliation",
    shippedAt: "2026-09-14",
    title: "Freelance payment reconciliation integrity",
    summary: "Required paid jobs to reconcile before closing and made payment references exact, immutable, duplicate-safe accounting evidence.",
    commit: "4be5965",
    areas: ["freelance", "accounting"],
  },
  {
    id: "2026-09-14-proposal-expiry-audit",
    shippedAt: "2026-09-14",
    title: "Audited proposal expiration",
    summary: "Recorded append-only audit events when pending or approved proposals expire, including the previous state and exact proposal hash.",
    commit: "8e34852",
    areas: ["proposals", "audit"],
  },
  {
    id: "2026-09-14-unit-lifecycle",
    shippedAt: "2026-09-14",
    title: "Guarded unit lifecycle",
    summary: "Added explicit owner-controlled pause and kill states that prevent stopped units from proposing, cycling, or starting approved work.",
    commit: "4017ad8",
    areas: ["kernel", "policy"],
  },
  {
    id: "2026-09-13-transactional-kernel",
    shippedAt: "2026-09-13",
    title: "Transactional holding-company kernel",
    summary: "Introduced the SQLite control plane, immutable migrations, double-entry accounting, evidence repositories, proposal policy, and process locks.",
    commit: "c2cb11b",
    areas: ["kernel", "accounting", "security"],
  },
];

export function listBuildNotes(limit = 12): BuildNote[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("build note limit must be an integer from 1 to 50");
  return BUILD_NOTES.slice(0, limit).map((note) => ({ ...note, areas: [...note.areas] }));
}
