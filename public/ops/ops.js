(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const text = (node, value) => { if (node) node.textContent = String(value ?? ""); };
  const element = (tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; };
  const human = value => String(value ?? "Unknown").replace(/[_-]/g, " ").replace(/^./, c => c.toUpperCase());
  const date = value => { const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "Not set"; };
  const day = value => { const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "Not set"; };
  const amount = value => String(value ?? "—").replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
  const percent = value => Number.isFinite(Number(value)) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }) + "%" : "—";
  let refreshing = false;
  const viewNames = { overview: "Overview", portfolio: "Portfolio", revenue: "Revenue", work: "Work", activity: "Activity", evidence: "Evidence", system: "System" };
  const resolveView = view => view === "governance" ? "activity" : Object.hasOwn(viewNames, view) ? view : "overview";

  function selectView(view, updateHash = true) {
    // The skip link targets the current workspace, not a different view.
    if (view === "workspace") return;
    view = resolveView(view.split("/")[0]);
    if (!Object.hasOwn(viewNames, view) || typeof document.querySelectorAll !== "function") return;
    for (const panel of document.querySelectorAll("[data-view]")) panel.hidden = panel.dataset.view !== view;
    for (const button of document.querySelectorAll("[data-view-target]")) {
      const active = button.dataset.viewTarget === view;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    }
    text(byId("view-title"), viewNames[view]);
    if (updateHash && typeof location !== "undefined" && location.hash !== "#" + view) location.hash = view;
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
    focusRecord();
  }

  function focusRecord() {
    if (typeof location === "undefined") return;
    const [view, kind, encoded] = location.hash.slice(1).split("/");
    if (!encoded || !((view === "work" && ["job", "proposal"].includes(kind)) || (view === "portfolio" && kind === "unit"))) return;
    let key; try { key = decodeURIComponent(encoded); } catch { return; }
    const target = byId(kind + "-" + key);
    if (target) { target.tabIndex = -1; target.focus?.({ preventScroll: true }); target.scrollIntoView?.({ block: "center" }); }
  }

  const datasetState = { overview: { at: null }, proposals: { at: null } };
  const datasetPaths = { overview: "/workspace-api/overview", proposals: "/workspace-api/proposals" };
  let sessionLost = false;
  let actionsFresh = false;
  const overviewIds = ["summary", "workspace-boundaries", "revenue", "units", "work-list", "product-performance", "audit-events", "artifact-summaries", "build-notes", "capital-books", "revenue-concentration", "capital-envelopes", "capital-doctrine", "portfolio-scorecards", "decision-briefs", "autonomy-runs", "governance-debt-counts", "governance-debt-items"];
  function unavailable(dataset, message) {
    const ids = dataset === "overview" ? overviewIds : ["proposals", "approved"];
    for (const id of ids) byId(id)?.replaceChildren(element("p", "empty", message));
    if (dataset === "overview") {
      byId("attention-list")?.replaceChildren(element("p", "empty", message));
      text(byId("attention-count"), "Unavailable");
      text(byId("governance-debt-total"), "Unavailable");
      text(byId("envelope-total"), "Unavailable");
    }
  }
  function requireSignIn() {
    sessionLost = true;
    actionsFresh = false;
    unavailable("overview", "Sign in to load company data.");
    unavailable("proposals", "Sign in to load proposals.");
    text(byId("mode"), "Sign-in required");
    const link = element("a", "sign-in-link", "Sign in again");
    link.href = "/login";
    byId("sync")?.replaceChildren(element("span", "", "Your session could not be verified. "), link);
  }
  async function getJson(path) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetch(path, { headers: { Accept: "application/json" }, credentials: "same-origin", signal: controller.signal });
          if (response.status === 401 || response.status === 403 || response.redirected) {
            const error = new Error("Sign-in required"); error.auth = true; throw error;
          }
          if (!response.ok) throw new Error("Server unavailable");
          if (!(response.headers.get("content-type") || "").includes("application/json")) throw new Error("Unexpected response; refresh to retry");
          try { return await response.json(); } catch { throw new Error("Invalid data response"); }
        })(),
        new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("Request timed out")); }, 10000); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  function validateDataset(name, value) {
    if (name === "proposals") {
      if (!Array.isArray(value) || value.some(row => !row || typeof row !== "object" || typeof row.status !== "string")) throw new Error("Invalid proposal data");
    } else {
      if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.writeMode !== "boolean" || !value.revenue || typeof value.revenue !== "object") throw new Error("Invalid company data");
      for (const key of ["units", "paymentMetrics", "freelanceNext", "recentEvents", "artifactSummaries", "buildNotes", "autonomyRuns", "workspaceBoundaries"]) {
        if (value[key] !== undefined && (!Array.isArray(value[key]) || value[key].some(row => !row || typeof row !== "object"))) throw new Error("Invalid company data");
      }
    }
    return value;
  }

  async function postJson(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(value.error || `HTTP ${response.status}`));
    return value;
  }

  function renderOverview(value) {
    text(byId("mode"), value.writeMode ? "Decisions enabled" : "Read-only workspace");
    const revenue = value.revenue || {};
    const attention = value.attention;
    const counts = attention?.counts || {};
    const target = byId("summary");
    if (!target) return;
    target.replaceChildren();
    [["Overdue", counts.overdue ?? "—"], ["Reviews", counts.reviews ?? "—"], ["Decisions", counts.decisions ?? "—"], ["Next steps", counts.next ?? "—"]].forEach(([label, number]) => {
      const card = element("div", "metric"); card.append(element("small", "", label), element("strong", "", number)); target.append(card);
    });
    const queue = byId("attention-list");
    if (queue) {
      queue.replaceChildren();
      text(byId("attention-count"), attention ? `Showing ${attention.items.length} of ${attention.total}` : "Unavailable");
      if (!attention) queue.append(element("p", "empty", "Attention data unavailable."));
      else if (!attention.items.length) queue.append(element("p", "empty", "No recorded work or reviews need attention."));
      else for (const item of attention.items) {
        const row = element("a", "attention-row");
        row.href = /^#(?:work\/(?:job|proposal)|portfolio\/unit)\/[A-Za-z0-9%_.!~*'()-]+$/.test(item.href) ? item.href : "#overview";
        row.append(element("span", "attention-source", human(item.category) + " · " + human(item.source)), element("strong", "", human(item.title)), element("p", "muted", item.reason), element("small", "", `${human(item.unitId)} · ${human(item.unitStatus)} · ${item.dueAt ? item.dueAt.replace("T", " ").replace(".000Z", " UTC") : "No date recorded"}`));
        queue.append(row);
      }
    }
    const boundaries = byId("workspace-boundaries");
    if (boundaries) {
      boundaries.replaceChildren();
      if (!value.workspaceBoundaries?.length) boundaries.append(element("p", "empty", "Operating boundary data is unavailable."));
      for (const boundary of value.workspaceBoundaries || []) {
        const card = element("article", "boundary-card");
        const head = element("div", "boundary-head");
        head.append(element("small", "", boundary.label), element("span", boundary.tone === "guarded" ? "status stopped" : "status", boundary.state));
        card.append(head, element("p", "muted", boundary.detail));
        boundaries.append(card);
      }
    }
    const revenueTarget = byId("revenue");
    if (revenueTarget) {
      revenueTarget.replaceChildren();
      if (!revenue.earnings?.length) revenueTarget.append(element("p", "empty", "A clean slate. No earnings have been recorded yet."));
      for (const row of revenue.earnings || []) {
        const item = element("div", "ledger-row"), label = element("div", "ledger-label");
        label.append(element("span", "", human(row.source)), element("small", "", `${row.count} accounting ${row.count === 1 ? "record" : "records"}`));
        item.append(label, element("strong", "", `${amount(row.amount)} ${row.currency}`)); revenueTarget.append(item);
      }
      if (revenue.freelance?.length) revenueTarget.append(element("h3", "subheading", "Freelance job values · not additional earnings"));
      for (const row of revenue.freelance || []) {
        const item = element("div", "ledger-row"), label = element("div", "ledger-label");
        label.append(element("span", "", human(row.status)), element("small", "", `${row.count} ${row.count === 1 ? "job" : "jobs"}`));
        item.append(label, element("strong", "", `${amount(row.amount)} ${row.currency}`)); revenueTarget.append(item);
      }
    }
    const work = byId("work-list");
    if (work) {
      work.replaceChildren();
      if (!value.freelanceNext?.length) work.append(element("p", "empty", "Room for your next engagement. Open jobs will appear here with a clear next step."));
      for (const job of value.freelanceNext || []) {
        const card = element("article", job.overdue ? "job overdue" : "job");
        card.id = "job-" + job.id;
        card.append(element("strong", "", human(job.action)), element("small", "", job.id), element("p", "", `${human(job.status)} · ${job.overdue ? "Overdue · " : ""}${job.dueAt ? `Due ${date(job.dueAt)}` : "No delivery date"}`)); work.append(card);
      }
      if (value.freelanceNext?.length >= 20) work.append(element("p", "muted", "Showing a bounded work list including linked attention items. Use freelance next for the complete queue."));
    }
    const units = byId("units");
    if (units) {
      units.replaceChildren();
      for (const unit of value.units || []) {
        const card = element("article", "unit");
        card.append(element("small", "", unit.id), element("strong", "", unit.name), element("p", "", unit.mandate), element("span", ["paused", "killed"].includes(unit.status) ? "status stopped" : "status", `${human(unit.status)} · ${human(unit.defaultRisk)}`));
        units.append(card);
      }
    }
    const performance = byId("product-performance");
    if (performance) {
      performance.replaceChildren();
      if (!value.paymentMetrics?.length) performance.append(element("p", "empty", "No catalog products are available."));
      for (const metric of value.paymentMetrics || []) {
        const card = element("article", "service");
        const head = element("div", "service-head");
        head.append(element("h3", "", metric.productName), element("span", "tag", metric.price));
        const stats = element("div", "service-stats");
        [["Requests", metric.calls], ["Completed", metric.successes], ["Completion", percent(metric.completionPct)]].forEach(([label, number]) => {
          const item = element("div", "");
          item.append(element("small", "", label), element("strong", "", number));
          stats.append(item);
        });
        card.append(head, element("code", "service-route", metric.route), stats, element("p", "metered", amount(metric.meteredValueUsdc) + " USDC metered value"));
        performance.append(card);
      }
    }
    const audit = byId("audit-events");
    if (audit) {
      audit.replaceChildren();
      if (!value.recentEvents?.length) audit.append(element("p", "empty", "No lifecycle events have been recorded yet."));
      for (const event of value.recentEvents || []) {
        const row = element("article", "audit-event");
        const body = element("div", "audit-body");
        body.append(element("h3", "", human(event.action)), element("p", "muted", human(event.actor) + " · " + human(event.outcome) + " · " + date(event.createdAt)));
        row.append(element("span", ["failed", "rejected"].includes(event.outcome) ? "audit-mark stopped" : "audit-mark"), body, element("span", "tag", human(event.unitId)));
        audit.append(row);
      }
    }
    const evidence = byId("artifact-summaries");
    if (evidence) {
      evidence.replaceChildren();
      if (!value.artifactSummaries?.length) evidence.append(element("p", "empty", "No artifact evidence has been recorded yet."));
      for (const artifact of value.artifactSummaries || []) {
        const card = element("article", "evidence-card");
        const head = element("div", "evidence-head");
        head.append(element("h3", "", human(artifact.kind)), element("span", artifact.retention === "active" ? "status" : "status stopped", human(artifact.retention)));
        card.append(head, element("p", "muted", human(artifact.unitId) + " · Schema " + artifact.schemaVersion + " · " + date(artifact.createdAt)), element("small", "hash-label", "Stored SHA-256"), element("code", "evidence-hash", artifact.sha256));
        evidence.append(card);
      }
    }
    const portfolio = value.portfolio || {};
    const capital = portfolio.capital || {};
    const debt = portfolio.governanceDebt || {};
    text(byId("governance-debt-total"), `${debt.total ?? 0} items`);
    const debtCounts = byId("governance-debt-counts");
    if (debtCounts) {
      debtCounts.replaceChildren();
      [["Overdue outcomes", debt.counts?.overdueOutcomes ?? 0], ["Reviews due", debt.counts?.dueReviews ?? 0], ["Follow-ups", debt.counts?.followUps ?? 0], ["Unreviewed units", debt.counts?.unreviewedUnits ?? 0]].forEach(([label, count]) => {
        const card = element("div", "debt-count");
        card.append(element("small", "", label), element("strong", "", count)); debtCounts.append(card);
      });
    }
    const debtItems = byId("governance-debt-items");
    if (debtItems) {
      debtItems.replaceChildren();
      if (!debt.items?.length) debtItems.append(element("p", "empty", "No review obligations need attention."));
      for (const item of debt.items || []) {
        const card = element("article", "debt-item");
        const label = item.kind === "overdue_outcome" ? "Close overdue milestone" : item.kind === "review_due" ? "Record next review" : item.kind === "follow_up" ? "Record a fresh review" : "Record first review";
        card.append(element("strong", "", item.unitName), element("span", "status stopped", label));
        const detail = item.kind === "overdue_outcome" || item.kind === "review_due"
          ? `${human(item.period)} · due ${day(item.dueAt)} · ${item.daysOverdue} days overdue`
          : item.kind === "follow_up" ? `${human(item.period)} · latest milestone missed or superseded` : `${human(item.unitStatus)} unit`;
        card.append(element("p", "muted", detail)); debtItems.append(card);
      }
      if (debt.total > debt.items.length) debtItems.append(element("p", "muted", `Showing the first ${debt.items.length} of ${debt.total} obligations.`));
    }
    const books = byId("capital-books");
    if (books) {
      books.replaceChildren();
      if (!capital.cashBooks?.length) books.append(element("p", "empty", "No cash book balances are available."));
      for (const book of capital.cashBooks || []) {
        const row = element("div", "ledger-row");
        row.append(element("span", "", book.currency), element("strong", "", amount(book.balance) + " " + book.currency));
        books.append(row);
      }
    }
    const concentration = byId("revenue-concentration");
    if (concentration) {
      concentration.replaceChildren();
      if (!portfolio.concentration?.length) concentration.append(element("p", "empty", "No recorded earnings yet; concentration will appear after the first record."));
      for (const item of portfolio.concentration || []) {
        const row = element("article", "concentration-row");
        row.append(element("strong", "", `${percent(item.topSharePct)} from ${human(item.topSource)}`), element("span", item.band === "concentrated" ? "status stopped" : "status", human(item.band)), element("p", "muted", `${item.sourceCount} ${item.sourceCount === 1 ? "source" : "sources"} · ${amount(item.totalRecorded)} ${item.currency} recorded`));
        concentration.append(row);
      }
    }
    text(byId("envelope-total"), `${amount(capital.totalPlanningEnvelopeUsdc)} USDC total`);
    const envelopes = byId("capital-envelopes");
    if (envelopes) {
      envelopes.replaceChildren();
      if (!capital.envelopes?.length) envelopes.append(element("p", "empty", "No unit planning envelopes are configured."));
      for (const item of capital.envelopes || []) {
        const card = element("article", item.overEnvelope ? "envelope over" : "envelope");
        const head = element("div", "envelope-head");
        head.append(element("strong", "", item.name), element("span", "tag", percent(item.portfolioSharePct) + " of envelopes"));
        const meter = element("div", "envelope-meter"), fill = element("span", "");
        fill.style.width = `${Math.min(100, Math.max(0, Number(item.utilizationPct || 0)))}%`; meter.append(fill);
        card.append(head, element("p", "envelope-value", `${amount(item.spentUsdc)} / ${amount(item.envelopeUsdc)} USDC`), meter, element("small", "muted", item.utilizationPct === null ? "No configured ceiling" : `${percent(item.utilizationPct)} used · ${amount(item.remainingUsdc)} USDC remaining`));
        envelopes.append(card);
      }
    }
    const doctrine = byId("capital-doctrine");
    if (doctrine) {
      doctrine.replaceChildren();
      for (const principle of capital.doctrine || []) {
        const card = element("article", "doctrine");
        card.append(element("strong", "", principle.name), element("p", "muted", principle.rule));
        doctrine.append(card);
      }
    }
    const scorecards = byId("portfolio-scorecards");
    if (scorecards) {
      scorecards.replaceChildren();
      if (!portfolio.scorecards?.length) scorecards.append(element("p", "empty", "No business-unit scorecards are available."));
      for (const unit of portfolio.scorecards || []) {
        const card = element("article", "portfolio-card");
        card.id = "unit-" + unit.unitId;
        const head = element("div", "portfolio-card-head");
        head.append(element("div", "", unit.name), element("span", ["hold", "explore"].includes(unit.signal) ? "status stopped" : "status", human(unit.signal)));
        const proof = unit.evidence || {};
        card.append(head, element("small", "portfolio-role", `${human(unit.role)} · ${human(unit.status)}`), element("p", "muted", unit.rationale), element("div", "proof-strip", `${proof.earnRecords || 0} earnings · ${proof.completedProposals || 0} completions · ${proof.activeArtifacts || 0} artifacts · ${proof.openWork || 0} open work · ${proof.successfulRequests || 0} successful requests`));
        const review = unit.review;
        const reviewLine = review?.outcome
          ? `Milestone ${human(review.outcome.status)} · ${human(review.period)} · recorded ${day(review.outcome.recordedAt)}`
          : review
          ? `${human(review.state)} review · ${human(review.period)} · ${human(review.decision)} · next ${day(review.nextReviewAt)}`
          : "Owner review not yet recorded";
        card.append(element("div", ["due", "missed", "superseded"].includes(review?.state) ? "review-line due" : "review-line", reviewLine));
        if (review?.thesis) card.append(element("p", "review-thesis", `Thesis: ${review.thesis}`));
        if (review?.milestone) card.append(element("p", "review-milestone", `Milestone: ${review.milestone}`));
        if (review?.outcome) card.append(element("p", "review-outcome", `Outcome note: ${review.outcome.note} · ${review.outcome.evidenceCount} evidence ${review.outcome.evidenceCount === 1 ? "reference" : "references"}`));
        scorecards.append(card);
      }
    }
    const briefs = byId("decision-briefs");
    if (briefs) {
      briefs.replaceChildren();
      if (!portfolio.decisionBriefs?.length) briefs.append(element("p", "empty", "No decision briefs are available."));
      for (const brief of portfolio.decisionBriefs || []) {
        const card = element("article", "decision-brief");
        const head = element("div", "brief-head");
        head.append(element("h3", "", brief.unitName), element("span", brief.prompt === "consider_pausing" ? "status stopped" : "status", human(brief.prompt)));
        card.append(head, element("p", "brief-reason", brief.reason));
        const budget = brief.budget;
        card.append(element("p", "brief-budget", budget ? `${amount(budget.spentUsdc)} / ${amount(budget.envelopeUsdc)} USDC recorded spend / planning envelope${budget.overEnvelope ? " · over envelope" : ""}` : "No planning envelope configured"));
        const change = brief.sinceReview;
        const delta = change?.delta || {};
        const deltaText = change ? `Since ${human(change.period)} review: ${delta.earnRecords || 0} earnings · ${delta.completedProposals || 0} completions · ${delta.activeArtifacts || 0} active artifacts · ${delta.openWork || 0} open work · ${delta.successfulRequests || 0} successful requests (net count changes)` : "No prior review baseline";
        card.append(element("p", "brief-change", deltaText));
        const milestone = brief.currentMilestone;
        card.append(element("p", "brief-milestone", milestone ? `Next milestone: ${milestone.description} · ${milestone.outcome ? human(milestone.outcome) : "Open"} · review by ${day(milestone.nextReviewAt)}` : "Next milestone: not yet recorded"));
        for (const [label, values, className] of [["Evidence for", brief.proofFor, "brief-for"], ["Cautions", brief.proofAgainst, "brief-against"], ["Missing evidence", brief.missingEvidence, "brief-missing"]]) {
          const section = element("div", className);
          section.append(element("strong", "", label));
          if (!values?.length) section.append(element("p", "muted", "None recorded."));
          for (const line of values || []) section.append(element("p", "", line));
          card.append(section);
        }
        card.append(element("small", "brief-owner", `Last owner decision: ${brief.ownerDecision ? human(brief.ownerDecision) : "Not recorded"} · new decisions are recorded locally`));
        briefs.append(card);
      }
    }
    const runs = byId("autonomy-runs");
    if (runs) {
      runs.replaceChildren();
      if (!value.autonomyRuns?.length) runs.append(element("p", "empty", "No one-shot autonomy runs recorded yet."));
      for (const run of value.autonomyRuns || []) {
        const card = element("article", "decision-brief");
        const head = element("div", "brief-head");
        head.append(element("h3", "", `${human(run.unitId || "portfolio")} · ${human(run.action)}`), element("span", run.status === "failed" ? "status stopped" : "status", human(run.status)));
        card.append(head, element("p", "muted", `${day(run.startedAt)} · ${human(run.verdict)} · ${run.reason}`));
        for (const shadow of run.shadow || []) {
          const line = element("p", "brief-change", `${human(shadow.lane)} shadow: ${human(shadow.verdict)} · ${shadow.reason} ${shadow.proposedSizeUsdc ? `· hypothetical ${shadow.proposedSizeUsdc} USDC` : ""}`);
          card.append(line);
          card.append(element("small", "brief-owner", `${shadow.source} · ${shadow.ageSeconds === null ? "quote age unavailable" : `${shadow.ageSeconds}s old`} · ${shadow.costs}`));
          card.append(element("small", "brief-owner", `Gates: ${(shadow.gates || []).join(" · ")}`));
        }
        runs.append(card);
      }
    }
    const notes = byId("build-notes");
    if (notes) {
      notes.replaceChildren();
      if (!value.buildNotes?.length) notes.append(element("p", "empty", "No shipped increments have been recorded yet."));
      for (const note of value.buildNotes || []) {
        const card = element("article", "build-note");
        const meta = element("div", "note-meta");
        meta.append(element("span", "", day(note.shippedAt + "T12:00:00Z")), element("span", "", note.commit));
        const areas = element("div", "note-areas");
        for (const area of note.areas || []) areas.append(element("span", "tag", human(area)));
        card.append(meta, element("h3", "", note.title), element("p", "muted", note.summary), areas);
        notes.append(card);
      }
    }
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    sessionLost = false;
    actionsFresh = false;
    if (byId("refresh")) byId("refresh").disabled = true;
    // Remove controls immediately, including while a refresh is pending.
    if (typeof document.querySelectorAll === "function") {
      for (const button of document.querySelectorAll(".actions button")) button.disabled = true;
    }
    text(byId("sync"), "Refreshing company data and proposals…");
    const results = {};
    try {
      await Promise.all(["overview", "proposals"].map(async name => {
        try {
          const value = validateDataset(name, await getJson(datasetPaths[name]));
          results[name] = { value, at: new Date().toISOString() };
        } catch (error) {
          results[name] = { error: error.message || "Connection unavailable" };
          if (error.auth) requireSignIn();
        }
      }));
      if (sessionLost) return;
      const overview = results.overview;
      const proposals = results.proposals;
      if (!overview.error) {
        try { renderOverview(overview.value); datasetState.overview.at = overview.at; }
        catch { overview.error = "Invalid company data"; }
      }
      if (overview.error) unavailable("overview", "Unavailable — " + overview.error + ". Refresh to retry.");
      actionsFresh = !overview.error && !proposals.error;
      if (!proposals.error) {
        try {
          for (const [id, status, empty] of [["proposals", "pending_approval", "No proposals need your decision."], ["approved", "approved", "No approved local actions queued."]]) {
            const target = byId(id);
            if (!target) continue;
            target.replaceChildren();
            const rows = proposals.value.filter(row => row.status === status);
            if (!rows.length) target.append(element("p", "empty", empty));
            for (const proposal of rows) renderProposal(target, proposal, actionsFresh && overview.value.writeMode);
          }
          datasetState.proposals.at = proposals.at;
        } catch { proposals.error = "Invalid proposal data"; actionsFresh = false; }
      }
      if (proposals.error) unavailable("proposals", "Unavailable — " + proposals.error + ". Refresh to retry.");
      if (overview.error || proposals.error) text(byId("mode"), overview.error && proposals.error ? "Disconnected" : "Partial data · actions disabled");
      const summary = ["overview", "proposals"].map(name => {
        const label = name === "overview" ? "Company data" : "Proposals";
        const last = datasetState[name].at;
        return results[name].error
          ? label + ": unavailable" + (last ? " (last received " + date(last) + ")" : " (not loaded)")
          : label + ": received " + date(last);
      });
      text(byId("sync"), summary.join(" · ") + ". Refresh data to retry or update.");
      focusRecord();
    } finally {
      refreshing = false;
      if (byId("refresh")) byId("refresh").disabled = false;
    }
  }

  function renderProposal(parent, proposal, writeMode) {
    const card = element("article", "proposal");
    card.id = "proposal-" + proposal.id;
    const head = element("div", "proposal-head");
    const title = element("div", "proposal-title", `${human(proposal.unitId)} · ${human(proposal.actionType)}`);
    const meta = element("div", "proposal-meta", `${human(proposal.riskClass)} · Expires ${date(proposal.expiresAt)}`);
    head.append(title, meta);
    card.append(head);
    if (typeof proposal.expectedResult === "string") card.append(element("p", "muted", proposal.expectedResult));
    const details = element("details"), pre = element("pre");
    pre.textContent = JSON.stringify({ target: proposal.target, payload: proposal.payload, expectedResult: proposal.expectedResult, proposalHash: proposal.proposalHash }, null, 2);
    details.append(element("summary", "", "Inspect proposal evidence & technical details"), pre); card.append(details);
    if (writeMode) {
      const actions = element("div", "actions");
      const key = (prefix) => `${prefix}-${proposal.id}-${crypto.randomUUID()}`;
      const run = async (button, action) => {
        if (!actionsFresh || sessionLost || refreshing) return;
        button.disabled = true;
        try { await action(); await refresh(); } catch (error) { window.alert(`Action failed: ${error.message}`); button.disabled = false; }
      };
      if (proposal.status === "pending_approval") {
        const approve = element("button", "action approve", "Approve");
        const reject = element("button", "action reject", "Reject");
        approve.addEventListener("click", () => { const reason = window.prompt("Approval reason", "approved in local console"); if (reason !== null) void run(approve, () => postJson(`/workspace-api/proposals/${encodeURIComponent(proposal.id)}/approve`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("approve") })); });
        reject.addEventListener("click", () => { const reason = window.prompt("Rejection reason", "rejected in local console"); if (reason !== null) void run(reject, () => postJson(`/workspace-api/proposals/${encodeURIComponent(proposal.id)}/reject`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("reject") })); });
        actions.append(approve, reject);
      } else if (proposal.status === "approved") {
        const execute = element("button", "action approve", "Execute local action");
        execute.addEventListener("click", () => void run(execute, () => postJson(`/workspace-api/proposals/${encodeURIComponent(proposal.id)}/execute`, { reason: "executed in local console", proposalHash: proposal.proposalHash, idempotencyKey: key("execute") })));
        actions.append(execute);
      }
      if (actions.childElementCount) card.append(actions);
    }
    parent.append(card);
  }

  byId("refresh")?.addEventListener("click", refresh);
  if (typeof document.querySelectorAll === "function" && typeof window !== "undefined") {
    window.addEventListener("hashchange", () => selectView(location.hash.slice(1), false));
    selectView(location.hash.slice(1), false);
  }
  refresh();
})();
