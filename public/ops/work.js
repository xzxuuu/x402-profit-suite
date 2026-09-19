(() => {
  "use strict";
  globalThis.BHWork = {
    create({ byId, element, human }) {
      let queue = "jobs", state = "all", unit = "all", note = "";
      const ready = { overview: false, proposals: false };
      let workSummary = null;
      const ids = { jobs: "work-list", pending: "proposals", approved: "approved" };
      const rows = name => [...(byId(ids[name])?.children || [])].filter(node => node.dataset?.workQueue === name);
      function options(id, values, current, label) {
        const select = byId(id); if (!select) return current;
        const available = [...new Set(values)].sort();
        const selected = available.includes(current) ? current : "all";
        const choices = [element("option", "", label), ...available.map(value => {
          const option = element("option", "", human(value)); option.value = value; return option;
        })];
        choices[0].value = "all"; select.replaceChildren(...choices); select.value = selected;
        return selected;
      }
      function render() {
        for (const panel of document.querySelectorAll("[data-work-panel]")) panel.hidden = panel.dataset.workPanel !== queue;
        for (const link of document.querySelectorAll("[data-work-tab]")) link.setAttribute("aria-current", link.dataset.workTab === queue ? "page" : "false");
        for (const name of Object.keys(ids)) {
          const available = ready[name === "jobs" ? "overview" : "proposals"];
          if (byId("work-" + name + "-count")) byId("work-" + name + "-count").textContent = available ? `(${rows(name).length}${name === "jobs" ? " loaded" : ""})` : "(unavailable)";
        }
        const available = ready[queue === "jobs" ? "overview" : "proposals"];
        const records = available ? rows(queue) : [];
        state = options("work-state-filter", records.map(row => row.dataset.workState), state, "All states");
        unit = options("work-unit-filter", records.map(row => row.dataset.workUnit), unit, "All units");
        let shown = 0;
        for (const row of records) {
          row.hidden = (state !== "all" && row.dataset.workState !== state) || (unit !== "all" && row.dataset.workUnit !== unit);
          if (!row.hidden) shown++;
        }
        const total = queue === "jobs" && workSummary ? ` · ${workSummary.totalOpen} open jobs in total` : "";
        if (byId("work-filter-summary")) byId("work-filter-summary").textContent = available ? `${shown} of ${records.length} loaded records${total}. Filters apply to loaded records.` : "This queue is unavailable. Refresh data to retry.";
        if (byId("work-filter-message")) byId("work-filter-message").textContent = available && records.length && !shown ? "No records match these filters." : note;
      }
      function syncHash() {
        if (typeof location === "undefined" || !location.hash.startsWith("#work")) { render(); return; }
        const [, kind, encoded] = location.hash.slice(1).split("/");
        let target = null;
        if (encoded && ["job", "proposal"].includes(kind)) {
          try { target = byId(kind + "-" + decodeURIComponent(encoded)); } catch { /* Invalid link is handled below. */ }
          if (target?.dataset?.workQueue) {
            queue = target.dataset.workQueue;
            state = "all"; unit = "all"; note = "Showing the linked record; filters cleared.";
          } else {
            queue = kind === "job" ? "jobs" : "pending";
            note = ready[kind === "job" ? "overview" : "proposals"] ? "The linked record is not in the loaded queues. It may have changed state." : "";
          }
        } else {
          const next = Object.hasOwn(ids, kind) ? kind : "jobs";
          if (next !== queue) { state = "all"; unit = "all"; }
          queue = next; note = "";
        }
        render();
      }
      for (const [id, key] of [["work-state-filter", "state"], ["work-unit-filter", "unit"]]) {
        byId(id)?.addEventListener("change", () => {
          if (key === "state") state = byId(id).value; else unit = byId(id).value;
          note = "";
          // A filter edit leaves record mode; refresh must not clear this choice.
          if (typeof location !== "undefined" && location.hash.startsWith("#work/")) history.replaceState(null, "", "#work/" + queue);
          render();
        });
      }
      return {
        syncHash,
        setAvailable(dataset, available, summary) {
          ready[dataset] = available;
          if (dataset === "overview") workSummary = available ? summary ?? null : null;
          render();
        },
      };
    },
  };
})();
