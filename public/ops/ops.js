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
    const summary = value.ledger || {};
    const meter = value.meter || {};
    const counts = value.proposalCounts || {};
    const target = byId("summary");
    if (!target) return;
    target.replaceChildren();
    [["Equity", `$${summary.equity ?? "—"}`], ["Seller earned", `$${summary.earned ?? "—"}`], ["Metered revenue", `$${meter.revenueUsdc ?? "—"}`], ["Pending", counts.pending_approval ?? 0]].forEach(([label, number]) => {
      const card = element("div", "metric"); card.append(element("small", "", label), element("strong", "", number)); target.append(card);
    });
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
    try {
      const [overview, pending] = await Promise.all([getJson("/api/overview"), getJson("/api/proposals?status=pending_approval")]);
      renderOverview(overview);
      if (!proposals) return;
      proposals.replaceChildren();
      if (!pending.length) { proposals.append(element("p", "muted", "No proposals are waiting for an owner decision.")); return; }
      for (const proposal of pending) renderProposal(proposals, proposal, Boolean(overview.writeMode));
    } catch (error) {
      if (proposals) { proposals.replaceChildren(element("p", "muted", `Console unavailable: ${error.message}`)); }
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
      const approve = element("button", "action approve", "Approve");
      const reject = element("button", "action reject", "Reject");
      const key = (prefix) => `${prefix}-${proposal.id}-${Date.now()}`;
      approve.addEventListener("click", async () => { const reason = window.prompt("Approval reason", "approved in local console"); if (reason === null) return; await postJson(`/api/proposals/${encodeURIComponent(proposal.id)}/approve`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("approve") }); await refresh(); });
      reject.addEventListener("click", async () => { const reason = window.prompt("Rejection reason", "rejected in local console"); if (reason === null) return; await postJson(`/api/proposals/${encodeURIComponent(proposal.id)}/reject`, { reason, proposalHash: proposal.proposalHash, idempotencyKey: key("reject") }); await refresh(); });
      actions.append(approve, reject); card.append(actions);
    }
    parent.append(card);
  }

  byId("refresh")?.addEventListener("click", refresh);
  refresh();
})();
