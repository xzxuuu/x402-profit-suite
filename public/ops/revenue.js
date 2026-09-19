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
      return {
        update(revenue, metrics) {
          snapshot = { products: metrics || [] };
          books("revenue", revenue?.earnings || [], "source", "accounting records");
          books("workflow-values", revenue?.freelance || [], "status", "jobs");
          products();
          receipts(revenue);
        },
        clear(message) {
          snapshot = null;
          for (const id of ["revenue", "workflow-values", "product-performance", "receipt-classifications", "reviewed-evidence", "receipt-review-queue"]) byId(id)?.replaceChildren(element("p", "empty", message));
        },
      };
    },
  };
})();
