(() => {
  "use strict";
  const stamp = value => {
    if (!value) return "Not recorded";
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString().replace("T", " ").replace(".000Z", " UTC") : "Not recorded";
  };
  globalThis.BHActivity = {
    create({ byId, element, human }) {
      let snapshot = null, selected = "audit";
      const units = { audit: "", runs: "" };
      const linked = { audit: null, runs: null };
      const targets = { audit: "audit-events", runs: "autonomy-runs" };
      function syncHash() {
        if (typeof location !== "undefined" && /^#(?:activity|governance)(?:\/|$)/.test(location.hash)) {
          const parts = location.hash.split("/");
          selected = parts[1] === "runs" ? "runs" : "audit";
          if (parts[2] === "unit" && parts[3]) {
            try { linked[selected] = decodeURIComponent(parts[3]); units[selected] = linked[selected]; } catch { /* Invalid link leaves the current filter unchanged. */ }
            render(selected);
          }
        }
        for (const name of ["audit", "runs"]) {
          const panel = byId("activity-" + name + "-panel"); if (panel) panel.hidden = selected !== name;
          byId("activity-" + name + "-tab")?.setAttribute("aria-current", selected === name ? "page" : "false");
        }
      }
      function audit(event) {
        const row = element("details", "inspection-record");
        row.append(element("summary", "", `${human(event.action)} · ${human(event.outcome)} · ${human(event.unitId)}`), element("p", "muted", `Recorded ${stamp(event.createdAt)}`), element("p", "", `Actor: ${human(event.actor)}`));
        return row;
      }
      function run(record) {
        const row = element("details", "inspection-record");
        row.append(element("summary", "", `${human(record.unitId || "portfolio")} · ${human(record.action)} · ${human(record.status)}`));
        row.append(element("p", "muted", `Started ${stamp(record.startedAt)} · Completed ${stamp(record.completedAt)}`));
        row.append(element("p", "", `Policy: ${human(record.verdict)} · ${record.status === "failed" ? "Local run failed; inspect its audit record on the owner machine." : record.reason || "No reason recorded."}`));
        if (record.experiment) {
          const experiment = record.experiment;
          row.append(element("h3", "", "Local experiment brief"));
          for (const [label, value] of [["Assumption", experiment.assumption], ["Success criterion", experiment.successCriterion], ["Deliverable", experiment.deliverable], ["Review by", stamp(experiment.reviewAt)], ["Stop condition", experiment.stopCondition], ["Owner-attested outcome", experiment.outcome ? human(experiment.outcome) : "Unresolved — another experiment cannot open"]]) row.append(element("p", "", `${label}: ${value}`));
          row.append(element("p", "muted", "Artifact completion is not milestone success. Outcomes are recorded locally by the owner."));
        }
        if (record.candidates?.length) {
          row.append(element("h3", "", "Candidate decisions"));
          for (const candidate of record.candidates) row.append(element("p", "", `${human(candidate.unitId)} · ${human(candidate.verdict)}${candidate.selected ? " · Selected" : ""}: ${candidate.reason}`));
        }
        for (const lane of ["website", "spot", "yield"]) {
          const shadow = (record.shadow || []).find(item => item.lane === lane);
          const section = element("section", "shadow-lane");
          section.append(element("h3", "", `${human(lane)} shadow: ${shadow ? human(shadow.verdict) : "Not recorded"}`));
          if (!shadow) section.append(element("p", "muted", "No decision recorded for this lane. Eligibility is unknown."));
          else {
            section.append(element("p", "", shadow.reason));
            const fields = [
              ["Hypothetical size", shadow.proposedSizeUsdc == null ? "Not applicable" : `${shadow.proposedSizeUsdc} USDC`],
              ["Source", shadow.source || "Not recorded"],
              ["Quote / observation time", stamp(shadow.quotedAt)],
              ["Age at decision", Number.isFinite(shadow.ageSeconds) && shadow.ageSeconds >= 0 ? `${shadow.ageSeconds}s (not current age)` : "Unavailable"],
              ["Costs", shadow.costs || "Not recorded"],
              ["Gates", shadow.gates?.length ? shadow.gates.join(" · ") : "No gates recorded"],
            ];
            const list = element("dl", "shadow-fields");
            for (const [label, value] of fields) list.append(element("dt", "", label), element("dd", "", value));
            section.append(list);
          }
          row.append(section);
        }
        return row;
      }
      function render(name, focus = false) {
        const target = byId(targets[name]); if (!target || snapshot === null) return;
        const records = snapshot[name], limit = name === "audit" ? 20 : 10;
        const available = [...new Set(records.map(record => record.unitId || "portfolio"))].sort();
        if (linked[name] && !available.includes(linked[name])) available.push(linked[name]);
        if (!available.includes(units[name])) units[name] = "";
        target.replaceChildren();
        const label = element("label", "activity-unit-filter", "Filter by unit"), select = element("select");
        select.setAttribute("aria-label", name === "audit" ? "Audit unit" : "Run unit");
        const all = element("option", "", "All units"); all.value = ""; select.append(all);
        for (const unit of available) { const option = element("option", "", human(unit)); option.value = unit; select.append(option); }
        select.value = units[name];
        select.addEventListener("change", () => {
          if (snapshot === null) return;
          units[name] = select.value; linked[name] = null;
          if (typeof location !== "undefined" && location.hash.includes("/unit/")) history.replaceState(null, "", "#activity/" + name);
          render(name, true);
        });
        label.append(select); target.append(label);
        if (focus) select.focus?.();
        const visible = records.filter(record => !units[name] || (record.unitId || "portfolio") === units[name]);
        const count = element("p", "muted", `${visible.length} of ${records.length} loaded records · filters apply within latest ${limit} only`); count.setAttribute("role", "status"); target.append(count);
        if (!visible.length) target.append(element("p", "empty", records.length ? "No records match this unit within the loaded history." : name === "audit" ? "No lifecycle events have been recorded yet." : "No one-shot autonomy runs recorded yet."));
        for (const record of visible) target.append(name === "audit" ? audit(record) : run(record));
      }
      return {
        syncHash,
        update(value) { snapshot = { audit: value.recentEvents || [], runs: value.autonomyRuns || [] }; render("audit"); render("runs"); syncHash(); },
        clear(message) {
          snapshot = null; units.audit = ""; units.runs = ""; linked.audit = null; linked.runs = null;
          for (const id of Object.values(targets)) byId(id)?.replaceChildren(element("p", "empty", message));
        },
      };
    },
  };
})();
