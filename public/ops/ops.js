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
  const portfolioView = globalThis.BHPortfolio?.create({ byId, element, text, human, amount, day, percent });
  const workView = globalThis.BHWork?.create({ byId, element, human });
  const revenueView = globalThis.BHRevenue?.create({ byId, element, human, amount, percent });
  const evidenceView = globalThis.BHEvidence?.create({ byId, element, human, date });
  const activityView = globalThis.BHActivity?.create({ byId, element, human });
  const systemView = globalThis.BHSystem?.create({ byId, element, human, day });
  let refreshing = false;
  const viewNames = { overview: "Overview", crypto: "Crypto Intelligence", security: "Authorized Security", "research-agent": "Research Agent", archive: "Archive", portfolio: "Portfolio · Archive", revenue: "Revenue History", work: "Workflows · Archive", activity: "Activity · Archive", evidence: "Evidence · Archive", system: "System · Archive" };
  const archiveViews = new Set(["portfolio", "revenue", "work", "activity", "evidence", "system"]);
  const resolveView = view => view === "governance" ? "activity" : Object.hasOwn(viewNames, view) ? view : "overview";

  function selectView(view, updateHash = true) {
    // The skip link targets the current workspace, not a different view.
    if (view === "workspace") return;
    view = resolveView(view.split("/")[0]);
    if (!Object.hasOwn(viewNames, view) || typeof document.querySelectorAll !== "function") return;
    for (const panel of document.querySelectorAll("[data-view]")) panel.hidden = panel.dataset.view !== view;
    for (const button of document.querySelectorAll("[data-view-target]")) {
      const active = button.dataset.viewTarget === view || (button.dataset.viewTarget === "archive" && archiveViews.has(view));
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    }
    text(byId("view-title"), viewNames[view]);
    if (updateHash && typeof location !== "undefined" && location.hash !== "#" + view) location.hash = view;
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
    portfolioView?.syncHash();
    workView?.syncHash();
    activityView?.syncHash();
    evidenceView?.syncHash();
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
  const overviewIds = ["summary", "workspace-boundaries", "revenue", "units", "work-list", "product-performance", "revenue-opportunity-mode", "revenue-opportunity-summary", "revenue-opportunity-cards", "revenue-opportunity-runs", "crypto-opportunity-mode", "crypto-opportunity-summary", "crypto-opportunity-cards", "crypto-opportunity-runs", "security-opportunity-mode", "security-opportunity-summary", "security-opportunity-cards", "security-opportunity-runs", "research-agent-runs", "audit-events", "artifact-summaries", "build-notes", "capital-books", "revenue-concentration", "capital-envelopes", "capital-doctrine", "portfolio-scorecards", "decision-briefs", "autonomy-runs", "governance-debt-counts", "governance-debt-items"];
  function unavailable(dataset, message) {
    workView?.setAvailable(dataset, false);
    const ids = dataset === "overview" ? overviewIds : ["proposals", "approved"];
    for (const id of ids) byId(id)?.replaceChildren(element("p", "empty", message));
    if (dataset === "overview") {
      portfolioView?.clear(message);
      revenueView?.clear(message);
      evidenceView?.clear(message);
      activityView?.clear(message);
      byId("attention-list")?.replaceChildren(element("p", "empty", message));
      text(byId("attention-count"), "Unavailable");
      text(byId("governance-debt-total"), "Unavailable");
      text(byId("envelope-total"), "Unavailable");
    }
  }
  function requireSignIn() {
    sessionLost = true;
    systemView?.connection("signed-out");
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
      if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.writeMode !== "boolean" || !value.revenue || typeof value.revenue !== "object" || !value.revenuePipeline || typeof value.revenuePipeline !== "object" || !Array.isArray(value.revenuePipeline.opportunities) || !Array.isArray(value.revenuePipeline.recentRuns)) throw new Error("Invalid company data");
      for (const key of ["units", "paymentMetrics", "freelanceNext", "recentEvents", "artifactSummaries", "buildNotes", "autonomyRuns", "researchAgentRuns", "workspaceBoundaries"]) {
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
    systemView?.update(value);
    renderResearchAgentRuns(value.researchAgentRuns);
    revenueView?.update(value.revenue, value.paymentMetrics, value.revenuePipeline);
    revenueView?.updateFocus?.(value.revenuePipeline);
    const work = byId("work-list");
    if (work) {
      work.replaceChildren();
      if (!value.freelanceNext?.length) work.append(element("p", "empty", "Room for your next engagement. Open jobs will appear here with a clear next step."));
      for (const job of value.freelanceNext || []) {
        const card = element("article", job.overdue ? "job overdue" : "job");
        card.id = "job-" + job.id;
        card.dataset.workQueue = "jobs";
        card.dataset.workState = job.status;
        card.dataset.workUnit = "freelance";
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
    activityView?.update(value);
    evidenceView?.update(value.artifactSummaries);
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
    portfolioView?.update(portfolio);
  }

  const researchStatuses = new Set(["running", "completed", "skipped", "failed"]);
  const researchVerdicts = new Set(["observed", "insufficient_data", "blocked"]);
  const researchLanes = { "crypto-intelligence": "Crypto Intelligence", "base-token-profile": "Base Token Profile", "pump-fun-mint-profile": "Pump.fun Mint Profile", "authorized-security": "Authorized Security" };
  const researchPolicyVerdicts = { allow_local_research: "Allow local research", skip: "Skip" };
  const researchActionLabels = { collect_crypto_reference: "Crypto reference", profile_base_token: "Base token profile", profile_pump_fun_mint: "Exact Pump.fun mint profile", review_local_source: "Local source review" };
  const shortHash = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value) ? value.slice(0, 12) : null;
  const countValue = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : null;
  const ageLabel = value => Number.isSafeInteger(value) && value >= 0 && value <= 31_536_000 ? `${value.toLocaleString()}s at collection` : "Not recorded";
  function runSummary(status) {
    if (status === "completed") return "Local evidence collection finished; only recorded local artifacts may have been created.";
    if (status === "skipped") return "No active focused lane was eligible for local research.";
    if (status === "failed") return "A lane failed; underlying error details are intentionally omitted from this overview.";
    if (status === "running") return "This one-shot run has not recorded completion yet.";
    return "Run details are unavailable.";
  }
  function laneSummary(lane, status) {
    if (status === "failed") return "Lane failed; raw error details are intentionally omitted.";
    if (status === "skipped") return "Policy or unit state prevented this lane from running.";
    if (lane === "crypto-intelligence") return "Fixed BTC, ETH, and SOL reference observations; descriptive context only, not a trading signal.";
    if (lane === "base-token-profile") return "Exact-address, read-only Base token metadata at one pinned block; not a safety or investment assessment.";
    if (lane === "pump-fun-mint-profile") return "Owner-supplied exact Solana mint and derived Pump curve at one finalized slot; no market feed, score, yield, or trade recommendation.";
    if (lane === "authorized-security") return "Local TypeScript source heuristics only; findings are leads, not proof of exploitability or an audit.";
    return "Lane details are unavailable.";
  }
  function renderResearchAgentRuns(runs) {
    const target = byId("research-agent-runs");
    if (!target) return;
    target.replaceChildren();
    if (!Array.isArray(runs) || runs.length === 0) {
      target.append(element("p", "empty", "No local research runs recorded yet."));
      const command = element("p", "muted", "Start a one-shot from the owner checkout:");
      command.append(element("code", "", "npm run research -- once"));
      target.append(command, element("p", "muted", "This authenticated view is read-only; runs cannot be started remotely."));
      return;
    }
    for (const run of runs.slice(0, 10)) {
      if (!run || typeof run !== "object") continue;
      const status = researchStatuses.has(run.status) ? run.status : "unknown";
      const card = element("article", "proposal research-run");
      const title = element("div", "proposal-head");
      title.append(element("strong", "proposal-title", `${human(status)} · ${date(run.startedAt)}`));
      const reads = countValue(run.externalEffects?.publicReadRequests) ?? 0;
      const targetRequests = countValue(run.externalEffects?.targetRequests);
      title.append(element("span", "proposal-meta", `Policy ${typeof run.policyVersion === "string" && /^[a-z0-9-]{1,40}$/i.test(run.policyVersion) ? run.policyVersion : "version unrecorded"} · Model not used · ${reads} public read request${reads === 1 ? "" : "s"}${targetRequests === null ? "" : ` · ${targetRequests} target requests`}`));
      const policyVerdict = Object.hasOwn(researchPolicyVerdicts, run.policyVerdict) ? researchPolicyVerdicts[run.policyVerdict] : "Not recorded";
      const selectedActions = Array.isArray(run.selectedActions)
        ? run.selectedActions.filter(action => typeof action === "string" && Object.hasOwn(researchActionLabels, action)).map(action => researchActionLabels[action])
        : [];
      card.append(title,
        element("p", "proposal-meta", `Policy verdict · ${policyVerdict}`),
        element("p", "proposal-meta", `Selected local actions · ${selectedActions.length ? selectedActions.join(", ") : "None"}`),
        element("p", "muted", runSummary(status)));
      const inputHash = shortHash(run.inputSha256);
      if (inputHash) card.append(element("small", "evidence-hash", `Input snapshot SHA-256 · ${inputHash}…`));
      if (!Array.isArray(run.lanes) || !run.lanes.length) {
        card.append(element("p", "muted", "No lane result recorded."));
      } else {
        for (const lane of run.lanes.slice(0, 4)) {
          if (!lane || typeof lane !== "object") continue;
          const laneName = researchLanes[lane.lane] || "Unknown lane";
          const laneStatus = researchStatuses.has(lane.status) ? lane.status : "unknown";
          const verdict = researchVerdicts.has(lane.verdict) ? human(lane.verdict) : "Unknown";
          const section = element("section", "shadow-lane");
          section.append(element("h3", "", laneName));
          const fields = element("dl", "shadow-fields");
          const addField = (label, value) => fields.append(element("dt", "", label), element("dd", "", value));
          addField("Result", `${human(laneStatus)} · ${verdict}`);
          addField("Evidence age", ageLabel(lane.evidenceAgeSeconds));
          addField("Observed / missing / findings", `${countValue(lane.observedCount) ?? "—"} / ${countValue(lane.missingCount) ?? "—"} / ${countValue(lane.findingCount) ?? "—"}`);
          const sourceHash = shortHash(lane.sourceSnapshotSha256);
          if (sourceHash) addField("Source snapshot SHA-256", `${sourceHash}…`);
          section.append(fields, element("p", "muted", laneSummary(lane.lane, laneStatus)));
          if (lane.artifact && typeof lane.artifact === "object") {
            const artifactKind = typeof lane.artifact.kind === "string" && /^[a-z0-9_-]{1,60}$/i.test(lane.artifact.kind) ? human(lane.artifact.kind) : "Local artifact";
            const artifactHash = shortHash(lane.artifact.sha256);
            section.append(element("p", "muted", `Artifact receipt · ${artifactKind} · ${date(lane.artifact.createdAt)}${artifactHash ? ` · SHA-256 ${artifactHash}…` : ""}`));
          } else {
            section.append(element("p", "muted", "No local artifact receipt."));
          }
          card.append(section);
        }
      }
      target.append(card);
    }
    if (!target.children.length) target.append(element("p", "empty", "No readable local research runs are available."));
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
    systemView?.connection("refreshing", datasetState);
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
        try { renderOverview(overview.value); workView?.setAvailable("overview", true, overview.value.workSummary); datasetState.overview.at = overview.at; }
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
          workView?.setAvailable("proposals", true);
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
      systemView?.connection("settled", datasetState, results, overview.value?.writeMode === true);
      workView?.syncHash();
      focusRecord();
    } finally {
      refreshing = false;
      if (byId("refresh")) byId("refresh").disabled = false;
    }
  }

  function renderProposal(parent, proposal, writeMode) {
    const card = element("article", "proposal");
    card.id = "proposal-" + proposal.id;
    card.dataset.workQueue = proposal.status === "approved" ? "approved" : "pending";
    card.dataset.workUnit = proposal.unitId;
    const expiry = Date.parse(proposal.expiresAt);
    const expired = Number.isFinite(expiry) && expiry <= Date.now();
    const validWindow = Number.isFinite(expiry) && !expired;
    card.dataset.workState = expired ? "expired" : !Number.isFinite(expiry) ? "expiry_unknown" : proposal.status;
    const head = element("div", "proposal-head");
    const title = element("div", "proposal-title", `${human(proposal.unitId)} · ${human(proposal.actionType)}`);
    const meta = element("div", "proposal-meta", `${human(card.dataset.workState)} · ${human(proposal.riskClass)} · ${expired ? "Expired" : "Expires"} ${date(proposal.expiresAt)}`);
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
        if (validWindow) actions.append(approve);
        actions.append(reject);
      } else if (proposal.status === "approved" && validWindow) {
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
