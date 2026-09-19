(() => {
  "use strict";
  globalThis.BHEvidence = {
    create({ byId, element, human, date, copy = value => navigator.clipboard.writeText(value) }) {
      let records = null, generation = 0;
      const filters = { unitId: "", kind: "", retention: "" };
      let linkedUnit = null;
      function syncHash() {
        if (typeof location === "undefined" || !location.hash.startsWith("#evidence/unit/")) return;
        try { linkedUnit = decodeURIComponent(location.hash.slice("#evidence/unit/".length)); } catch { return; }
        filters.unitId = linkedUnit; filters.kind = ""; filters.retention = "";
        render();
      }
      function render(focusField) {
        const target = byId("artifact-summaries");
        if (!target || records === null) return;
        const revision = ++generation;
        target.replaceChildren();
        const controls = element("div", "inspection-filters");
        let focusTarget;
        for (const [field, title] of [["unitId", "Unit"], ["kind", "Kind"], ["retention", "Retention"]]) {
          const label = element("label", "", title), select = element("select");
          select.setAttribute("aria-label", title);
          const all = element("option", "", `All ${title.toLowerCase()} values`); all.value = ""; select.append(all);
          const choices = [...new Set(records.map(record => record[field]))].sort();
          if (field === "unitId" && linkedUnit && !choices.includes(linkedUnit)) choices.push(linkedUnit);
          for (const value of choices) {
            const option = element("option", "", human(value)); option.value = value; select.append(option);
          }
          if (!choices.includes(filters[field])) filters[field] = "";
          select.value = filters[field];
          select.addEventListener("change", () => {
            if (records === null) return;
            filters[field] = select.value;
            if (field === "unitId") linkedUnit = null;
            if (typeof location !== "undefined" && location.hash.startsWith("#evidence/unit/")) history.replaceState(null, "", "#evidence");
            render(field);
          });
          if (field === focusField) focusTarget = select;
          label.append(select); controls.append(label);
        }
        target.append(controls);
        focusTarget?.focus?.();
        const visible = records.filter(record => Object.entries(filters).every(([key, value]) => !value || record[key] === value));
        const count = element("p", "muted", `${visible.length} of ${records.length} loaded records · filters apply within latest 20 only`);
        count.setAttribute("role", "status"); target.append(count);
        if (!visible.length) {
          target.append(element("p", "empty", records.length ? "No evidence matches these filters within the latest 20 records." : "No artifact evidence has been recorded yet."));
          return;
        }
        for (const artifact of visible) {
          const details = element("details", "inspection-record");
          const summary = element("summary", "", `${human(artifact.kind)} · ${human(artifact.unitId)} · ${human(artifact.retention)}`);
          details.append(summary, element("p", "muted", `Recorded ${date(artifact.createdAt)} · Schema ${artifact.schemaVersion}`));
          details.append(element("p", "muted", "Stored SHA-256 identity — not a fresh verification of file bytes."), element("code", "evidence-hash", artifact.sha256));
          const feedback = element("p", "copy-feedback"); feedback.setAttribute("role", "status");
          const button = element("button", "copy-hash", "Copy stored hash"); button.type = "button";
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await copy(artifact.sha256);
              if (generation === revision) feedback.textContent = "Stored hash copied.";
            } catch {
              if (generation === revision) feedback.textContent = "Could not copy. Select the displayed hash and copy it manually.";
            } finally { if (generation === revision) button.disabled = false; }
          });
          details.append(button, feedback); target.append(details);
        }
      }
      return {
        update(rows) { records = rows || []; syncHash(); render(); },
        syncHash,
        clear(message) {
          records = null; linkedUnit = null; generation++;
          for (const key of Object.keys(filters)) filters[key] = "";
          byId("artifact-summaries")?.replaceChildren(element("p", "empty", message));
        },
      };
    },
  };
})();
