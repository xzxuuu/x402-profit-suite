(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const text = (node, value) => { if (node) node.textContent = String(value ?? ""); };
  const element = (tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; };

  async function getJson(path) {
    const response = await fetch(path, { headers: { Accept: "application/json" }, credentials: "same-origin" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function postJson(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(value.error || `HTTP ${response.status}`));
    return value;
  }

  function renderOverview(value) {
    text(byId("mode"), value.writeMode ? "write mode" : "read-only");
    const revenue = value.revenue || {};
    const traffic = revenue.traffic || {};
    const counts = value.proposalCounts || {};
    const target = byId("summary");
    if (!target) return;
    target.replaceChildren();
    [["Requests (includes probes)", traffic.requests ?? "—"], ["Successful requests", traffic.successful ?? "—"], ["Awaiting payment", revenue.attention?.awaitingPayment ?? "—"], ["Pending proposals", counts.pending_approval ?? 0]].forEach(([label, number]) => {
      const card = element("div", "metric"); card.append(element("small", "", label), element("strong", "", number)); target.append(card);
    });
    const revenueTarget = byId("revenue");
    if (revenueTarget) {
      revenueTarget.replaceChildren();
      if (!revenue.earnings?.length) revenueTarget.append(element("p", "muted", "No earnings recorded."));
      for (const row of revenue.earnings || []) revenueTarget.append(element("p", "", `Recorded · ${row.source} · ${row.amount} ${row.currency} · ${row.count} records`));
      if (!revenue.freelance?.length) revenueTarget.append(element("p", "muted", "No freelance jobs recorded."));
      for (const row of revenue.freelance || []) revenueTarget.append(element("p", "", `Freelance · ${row.status} · ${row.amount} ${row.currency} · ${row.count} jobs`));
      const attention = revenue.attention || {};
      for (const [key, label] of [["needsReview", "Needs human review"], ["needsRevision", "Needs revision"], ["readyForDelivery", "Reviewed, ready for delivery"], ["needsReconciliation", "Paid, needs reconciliation"]]) {
        revenueTarget.append(element("p", "muted", `${label}: ${attention[key] ?? 0}`));
      }
    }
    const units = byId("units");
    if (units) {
      units.replaceChildren();
      for (const unit of value.units || []) {
        const card = element("article", "unit");
        card.append(element("small", "", unit.id), element("strong", "", unit.name), element("p", "", unit.mandate), element("span", "status", `${unit.status} · ${unit.defaultRisk}`));
        units.append(card);
      }
    }
  }

  async function refresh() {
    const proposals = byId("proposals");
    const approved = byId("approved");
    try {
      const [overview, allProposals] = await Promise.all([getJson("/api/overview"), getJson("/api/proposals")]);
      const pending = allProposals.filter((proposal) => proposal.status === "pending_approval");
      const approvedRows = allProposals.filter((proposal) => proposal.status === "approved");
      renderOverview(overview);
      if (proposals) {
        proposals.replaceChildren();
        if (!pending.length) proposals.append(element("p", "muted", "No proposals are waiting for an owner decision."));
        for (const proposal of pending) renderProposal(proposals, proposal, Boolean(overview.writeMode));
      }
      if (approved) {
        approved.replaceChildren();
        if (!approvedRows.length) approved.append(element("p", "muted", "No approved proposals are awaiting execution."));
        for (const proposal of approvedRows) renderProposal(approved, proposal, Boolean(overview.writeMode));
      }
    } catch (error) {
      for (const id of ["summary", "revenue", "units"]) byId(id)?.replaceChildren(element("p", "muted", "Unavailable — refresh to retry."));
      if (proposals) { proposals.replaceChildren(element("p", "muted", `Console unavailable: ${error.message}`)); }
      if (approved) { approved.replaceChildren(element("p", "muted", `Console unavailable: ${error.message}`)); }
    }
  }

  function renderProposal(parent, proposal, writeMode) {
    const card = element("article", "proposal");
    const head = element("div", "proposal-head");
    const title = element("div", "proposal-title", `${proposal.unitId} · ${proposal.actionType}`);
    const meta = element("div", "proposal-meta", `${proposal.riskClass} · expires ${proposal.expiresAt}`);
    head.append(title, meta);
    card.append(head, element("div", "proposal-meta", `hash ${proposal.proposalHash}`));
    const pre = element("pre"); pre.textContent = JSON.stringify({ target: proposal.target, payload: proposal.payload, expectedResult: proposal.expectedResult }, null, 2); card.append(pre);
    if (writeMode) {
      const actions = element("div", "actions");
      const key = (prefix) => `${prefix}-${proposal.id}-${crypto.randomUUID()}`;
      const run = async (button, action) => {
        button.disabled = true;
        try { await action(); await refresh(); } catch (error) { window.alert(`Action failed: ${error.message}`); button.disabled = false; }
      };
      if (proposal.status === "pending_approval") {
        const approve = element("button", "action approve", "Approve");
        const reject = element("button", "action reject", "Reject");
        approve.addEventListener("click", () => { const reason = window.prompt("Approval reason", "approved in local console"); if (reason !== null) void run(approve, () => postJson(`/api/proposals/${encodeURIComponent(proposal.id)}/approve`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("approve") })); });
        reject.addEventListener("click", () => { const reason = window.prompt("Rejection reason", "rejected in local console"); if (reason !== null) void run(reject, () => postJson(`/api/proposals/${encodeURIComponent(proposal.id)}/reject`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("reject") })); });
        actions.append(approve, reject);
      } else if (proposal.status === "approved") {
        const execute = element("button", "action approve", "Execute local action");
        execute.addEventListener("click", () => void run(execute, () => postJson(`/api/proposals/${encodeURIComponent(proposal.id)}/execute`, { reason: "executed in local console", proposalHash: proposal.proposalHash, idempotencyKey: key("execute") })));
        actions.append(execute);
      }
      if (actions.childElementCount) card.append(actions);
    }
    parent.append(card);
  }

  byId("refresh")?.addEventListener("click", refresh);
  refresh();
})();
