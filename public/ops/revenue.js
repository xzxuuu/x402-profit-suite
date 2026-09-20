(() => {
  "use strict";
  const micros = value => {
    if (typeof value !== "string" || !/^\d+(?:\.\d{1,6})?$/.test(value)) return null;
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0"));
  };
  const decimal = value => `${value / 1000000n}.${String(value % 1000000n).padStart(6, "0")}`;
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  function sortedProducts(rows, key) {
    const supported = ["calls", "successes", "completionPct", "meteredValueUsdc", "productName"];
    if (!supported.includes(key)) key = "calls";
    const value = row => key === "meteredValueUsdc" ? micros(row[key]) : key === "completionPct" && !row.calls ? null : Number.isFinite(row[key]) ? row[key] : null;
    return [...rows].sort((a, b) => {
      if (key === "productName") return compare(a.productName, b.productName) || compare(a.route, b.route);
      const av = value(a), bv = value(b);
      return (av === null ? bv === null ? 0 : 1 : bv === null ? -1 : compare(bv, av)) || compare(a.route, b.route);
    });
  }
  globalThis.BHRevenue = {
    sortedProducts,
    create({ byId, element, human, amount, percent }) {
      let snapshot = null;
      function books(id, rows, field, noun) {
        const target = byId(id); if (!target) return;
        target.replaceChildren();
        if (!rows.length) { target.append(element("p", "empty", field === "source" ? "No earnings recorded." : "No job values recorded.")); return; }
        const currencies = [...new Set(rows.map(row => row.currency))].sort();
        for (const currency of currencies) {
          const group = rows.filter(row => row.currency === currency);
          const exact = group.map(row => micros(row.amount));
          const section = element("section", "currency-book");
          const total = exact.every(value => value !== null) ? amount(decimal(exact.reduce((sum, value) => sum + value, 0n))) + " " + currency : "Total unavailable";
          section.append(element("h3", "currency-total", total));
          for (const row of group) {
            const item = element("div", "ledger-row"), label = element("div", "ledger-label");
            label.append(element("span", "", human(row[field])), element("small", "", `${row.count} ${noun}`));
            item.append(label, element("strong", "", `${amount(row.amount)} ${currency}`)); section.append(item);
          }
          target.append(section);
        }
      }
      function products() {
        const target = byId("product-performance"); if (!target || !snapshot) return;
        target.replaceChildren();
        if (!snapshot.products.length) { target.append(element("p", "empty", "No catalog products are available.")); return; }
        const table = element("table", "performance-table");
        const caption = element("caption", "", "Requests, completed responses, and metered value by product");
        const head = element("thead"), header = element("tr");
        for (const label of ["Product / route", "Price per call", "Requests", "Completed", "Completion", "Metered value (USDC)"]) {
          const cell = element("th", "", label); cell.scope = "col"; header.append(cell);
        }
        head.append(header); const body = element("tbody");
        for (const metric of sortedProducts(snapshot.products, byId("product-sort")?.value || "calls")) {
          const row = element("tr");
          const name = element("th", "product-cell"); name.scope = "row";
          name.append(element("strong", "", metric.productName), element("code", "service-route", metric.route)); row.append(name);
          const money = micros(metric.meteredValueUsdc) === null ? "—" : amount(metric.meteredValueUsdc) + " USDC";
          for (const value of [metric.price ?? "—", Number.isFinite(metric.calls) ? metric.calls : "—", Number.isFinite(metric.successes) ? metric.successes : "—", metric.calls > 0 && Number.isFinite(metric.completionPct) ? percent(metric.completionPct) : "—", money]) row.append(element("td", "", value));
          body.append(row);
        }
        table.append(caption, head, body); target.append(table);
      }
      byId("product-sort")?.addEventListener("change", products);
      function receipts(revenue) {
        const target = byId("receipt-classifications"), evidence = byId("reviewed-evidence");
        if (target) {
          target.replaceChildren();
          const classes = revenue?.receiptClasses;
          if (!classes) target.append(element("p", "empty", "Receipt classification unavailable."));
          else {
            target.append(element("p", "", `Eligible external customer receipts: ${amount(classes.eligibleExternalUsdc)} USDC / ${amount(classes.thresholdUsdc)} USDC paper funding threshold · ${classes.canFund ? "Threshold met — execution still disabled" : "Not eligible"}`));
            target.append(element("p", "muted", classes.basis));
            for (const group of classes.groups || []) target.append(element("p", "", `${human(group.category)} · ${amount(group.amount)} ${group.currency} · ${group.count} records`));
          }
        }
        if (evidence) {
          evidence.replaceChildren();
          const receipt = revenue?.reviewedEvidence;
          if (!receipt) evidence.append(element("p", "empty", "No reviewed receipt available."));
          else {
          evidence.append(element("p", "", `Owner-reviewed handoff · ${receipt.approvedAt} · ${receipt.appliedCount} of ${receipt.expectedCount} exact-record exclusions applied`));
          evidence.append(element("p", "", receipt.finding), element("p", "muted", "These annotations preserve the original accounting records. Missing or ambiguous matches are not guessed."));
          for (const record of receipt.records || []) {
            if (!/^0x[a-f0-9]{64}$/.test(record.transaction)) continue;
            const row = element("p", "");
            const link = element("a", "", `${record.transaction.slice(0, 10)}…${record.transaction.slice(-6)}`);
            link.href = `https://base.blockscout.com/tx/${record.transaction}`;
            row.append(link, element("span", "", ` · ${human(record.state)}`)); evidence.append(row);
          }
          if (receipt.localRun) evidence.append(element("p", "muted", `Local assessment completed ${receipt.localRun.completedAt}. ${receipt.localRun.outcome}`));
          evidence.append(element("p", "", receipt.solana));
          }
        }
        const queue = byId("receipt-review-queue");
        if (queue) {
          queue.replaceChildren();
          const pending = revenue?.receiptReviewQueue;
          if (!pending) { queue.append(element("p", "empty", "Receipt review queue unavailable.")); return; }
          queue.append(element("p", "muted", `${pending.items.length} of ${pending.total} receipts needing review · latest ${pending.limit} only`));
          if (!pending.total) queue.append(element("p", "empty", "No unclassified receipts need review. This is not evidence of independent customer demand."));
          for (const receipt of pending.items) {
            const row = element("details", "inspection-record");
            row.append(element("summary", "", `${human(receipt.unitId)} · ${amount(receipt.amount)} ${receipt.currency} · ${human(receipt.reason)}`));
            row.append(element("p", "", `Recorded: ${receipt.recordedAt}`), element("p", "", receipt.nextStep), element("p", "muted", `Content SHA-256: ${receipt.fingerprint}`));
            queue.append(row);
          }
          queue.append(element("p", "muted", "Inspect the local queue with npm run receipts -- list. Classification is local, explicitly confirmed, and does not create a payment or accounting entry. This page has no approval action."));
        }
      }
      function opportunityPipeline(value, scope = "revenue", unitIds = null) {
        const mode = byId(`${scope}-opportunity-mode`);
        const summary = byId(`${scope}-opportunity-summary`);
        const cards = byId(`${scope}-opportunity-cards`);
        const history = byId(`${scope}-opportunity-runs`);
        const legacy = byId("revenue-legacy-v1");
        if (mode) mode.textContent = String(value?.enabled ? "Daily scan enabled" : "Daily scan disabled");
        if (legacy) legacy.textContent = value?.legacyV1?.readOnly
          ? `Archived V1 collections · ${Number.isSafeInteger(value.legacyV1.runs) ? value.legacyV1.runs : "—"} runs · ${Number.isSafeInteger(value.legacyV1.opportunities) ? value.legacyV1.opportunities : "—"} opportunities · read-only`
          : "Archived V1 collection counts unavailable.";
        if (summary) {
          summary.replaceChildren();
          if (!value) summary.append(element("p", "empty", "Opportunity pipeline unavailable."));
          else if (!value.latestRun) summary.append(element("p", "empty", value.enabled
            ? "No scan recorded yet. The daily scan is enabled and will run at the next scheduled time."
            : "No scan recorded yet. Scheduler is default-off; enable it only after the authenticated view and deployment are verified."));
          else {
            const run = value.latestRun;
            const status = element("span", `status ${run.policyVerdict === "eligible" ? "" : "stopped"}`, `${human(run.status)} · ${human(run.policyVerdict)}`);
            const detail = element("p", "", `${run.scheduledDay} · ${run.timezone} · ${run.opportunityCount} unit opportunities · ${run.artifactCreated ? "one local artifact created" : "no artifact created"}`);
            const reason = element("p", "muted", run.reason);
            const hash = element("small", "muted", run.inputSha256 ? `Input snapshot SHA-256 ${String(run.inputSha256).slice(0, 16)}…` : "Input snapshot hash unavailable");
            summary.append(status, detail, reason, hash);
          }
          summary.append(element("p", "muted", value?.schedule || "Schedule unavailable."));
        }
        if (cards) {
          cards.replaceChildren();
          const opportunities = (value?.opportunities || []).filter(item => !unitIds || unitIds.includes(item.unitId));
          if (!opportunities.length) cards.append(element("p", "empty", scope === "crypto" ? "No crypto-intelligence opportunity snapshot recorded yet." : scope === "security" ? "No authorized-security opportunity snapshot recorded yet." : "No opportunity snapshots recorded yet."));
          for (const item of opportunities) {
            const card = element("article", "opportunity-card");
            const head = element("div", "opportunity-head");
            const title = element("div", "opportunity-title");
            title.append(element("small", "eyebrow", `#${item.rank} · ${human(item.unitId)}`), element("h3", "", human(item.offerKey)));
            const status = element("span", `status ${item.status === "eligible" ? "" : "stopped"}`, human(item.status));
            head.append(title, status);
            card.append(head, element("p", "", item.offerHypothesis), element("p", "muted", `Buyer hypothesis: ${item.buyerHypothesis}`));
            card.append(element("p", "opportunity-verdict", item.statusReason));
            card.append(element("p", "muted", `Evidence freshness: ${human(item.freshness)} · ${item.artifactAvailable ? "local artifact recorded" : "no local artifact"}`));
            const pricing = element("p", "muted", `Pricing: ${item.pricingHypothesis}`); card.append(pricing);
            if (item.evidence?.length) {
              const evidence = element("details", "opportunity-details"); evidence.append(element("summary", "", `Evidence (${item.evidence.length})`));
              for (const datum of item.evidence) {
                const row = element("div", "pipeline-evidence");
                const age = datum.ageSeconds === null ? "age unknown" : datum.ageSeconds < 3600 ? `${Math.max(0, Math.floor(datum.ageSeconds / 60))}m old` : `${Math.floor(datum.ageSeconds / 3600)}h old`;
                row.append(element("strong", "", `${datum.label} · ${human(datum.freshness)}`), element("small", "muted", `${datum.source} · ${age}${datum.observedAt ? ` · ${datum.observedAt}` : ""}`), element("p", "", datum.fact));
                evidence.append(row);
              }
              card.append(evidence);
            }
            const lists = element("div", "opportunity-columns");
            const owner = element("div", "opportunity-detail"); owner.append(element("strong", "", "Owner input needed"));
            for (const note of item.ownerInputNeeded || []) owner.append(element("p", "", note));
            const costs = element("div", "opportunity-detail"); costs.append(element("strong", "", "Costs"));
            for (const note of item.knownCosts || []) costs.append(element("p", "", `Known · ${note}`));
            for (const note of item.unknownCosts || []) costs.append(element("p", "muted", `Unknown · ${note}`));
            lists.append(owner, costs); card.append(lists);
            if (item.policyGates?.length) {
              const gates = element("details", "opportunity-details"); gates.append(element("summary", "", `Policy gates (${item.policyGates.length})`));
              for (const gate of item.policyGates) gates.append(element("p", "", `${human(gate.state)} · ${gate.label}: ${gate.reason}`));
              card.append(gates);
            }
            cards.append(card);
          }
        }
        if (history) {
          history.replaceChildren();
          if (!value?.recentRuns?.length) history.append(element("p", "empty", "No scan history."));
          for (const run of value?.recentRuns || []) {
            const row = element("article", "pipeline-run");
            row.append(element("strong", "", `${run.scheduledDay} · ${human(run.status)} · ${human(run.policyVerdict)}`), element("p", "", `${run.opportunityCount} opportunities · ${run.artifactCreated ? "local artifact created" : "no artifact"} · model ${run.modelUsed ? "used" : "not used"}`), element("p", "muted", run.reason));
            if (run.inputSha256) row.append(element("small", "muted", `Input SHA-256 ${run.inputSha256}`));
            history.append(row);
          }
        }
      }
      return {
        update(revenue, metrics, pipeline) {
          snapshot = { products: metrics || [] };
          books("revenue", revenue?.earnings || [], "source", "accounting records");
          books("workflow-values", revenue?.freelance || [], "status", "jobs");
          products();
          receipts(revenue);
          opportunityPipeline(pipeline, "revenue");
        },
        updateFocus(pipeline) {
          opportunityPipeline(pipeline, "crypto", ["data"]);
          opportunityPipeline(pipeline, "security", ["security"]);
        },
        clear(message) {
          snapshot = null;
          for (const id of ["revenue", "workflow-values", "product-performance", "receipt-classifications", "reviewed-evidence", "receipt-review-queue"]) byId(id)?.replaceChildren(element("p", "empty", message));
          if (byId("revenue-legacy-v1")) byId("revenue-legacy-v1").textContent = message;
          if (byId("revenue-opportunity-mode")) byId("revenue-opportunity-mode").textContent = "";
          for (const id of ["revenue-opportunity-mode", "revenue-opportunity-summary", "revenue-opportunity-cards", "revenue-opportunity-runs", "crypto-opportunity-mode", "crypto-opportunity-summary", "crypto-opportunity-cards", "crypto-opportunity-runs", "security-opportunity-mode", "security-opportunity-summary", "security-opportunity-cards", "security-opportunity-runs"]) byId(id)?.replaceChildren(element("p", "empty", message));
        },
      };
    },
  };
})();
