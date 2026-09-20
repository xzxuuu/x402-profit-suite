(() => {
  "use strict";
  globalThis.BHPortfolio = {
    create({ byId, element, text, human, amount, day, percent }) {
      let snapshot = null;
      let selected = null;
      let state = "all";
      let attention = "all";
      let note = "";
      const needsReview = unit => {
        const brief = snapshot?.decisionBriefs?.find(row => row.unitId === unit.unitId);
        return !unit.review || ["due", "missed", "superseded"].includes(unit.review.state)
          || ["missed", "superseded"].includes(unit.review.outcome?.status)
          || ["investigate", "consider_pausing"].includes(brief?.prompt)
          || (snapshot?.reviewObligationUnitIds || []).includes(unit.unitId);
      };
      function units() { return snapshot?.scorecards || []; }
      function visible() {
        return units().filter(unit => (state === "all" || unit.status === state)
          && (attention === "all" || needsReview(unit) === (attention === "attention")));
      }
      function fromHash() {
        if (typeof location === "undefined" || !location.hash.startsWith("#portfolio/unit/")) return null;
        try { return decodeURIComponent(location.hash.slice("#portfolio/unit/".length)); } catch { return null; }
      }
      function writeSelection() {
        if (typeof location !== "undefined" && location.hash.startsWith("#portfolio")) {
          const hash = selected ? "#portfolio/unit/" + encodeURIComponent(selected) : "#portfolio";
          if (location.hash !== hash) history.replaceState(null, "", hash);
        }
      }
      function syncHash() {
        if (!snapshot) return;
        const requested = fromHash();
        if (!requested) return;
        if (!units().some(unit => unit.unitId === requested)) {
          note = "Linked unit is unavailable. Showing the first matching unit.";
          selected = visible()[0]?.unitId ?? null;
          writeSelection(); render(); return;
        }
        if (!visible().some(unit => unit.unitId === requested)) {
          state = "all"; attention = "all";
          if (byId("unit-state-filter")) byId("unit-state-filter").value = state;
          if (byId("unit-attention-filter")) byId("unit-attention-filter").value = attention;
          note = "Filters cleared to show the linked unit.";
        } else note = "";
        selected = requested; render();
      }
      function render() {
        const rows = visible();
        const target = byId("unit-list");
        if (target) {
          target.replaceChildren();
          for (const unit of rows) {
            const link = element("a", "unit-choice" + (unit.unitId === selected ? " selected" : ""));
            link.href = "#portfolio/unit/" + encodeURIComponent(unit.unitId);
            link.setAttribute?.("aria-current", unit.unitId === selected ? "true" : "false");
            link.append(element("strong", "", unit.name), element("small", "", human(unit.status) + " · " + (needsReview(unit) ? "Needs review" : "Routine")));
            target.append(link);
          }
          if (!rows.length) target.append(element("p", "empty", units().length ? "No units match these filters." : "No units recorded."));
        }
        const needing = units().filter(needsReview).length;
        if (byId("unit-list-count")) byId("unit-list-count").textContent = rows.length + " of " + units().length + " units · " + needing + " need review overall";
        if (byId("unit-selection-note")) byId("unit-selection-note").textContent = note;
        const unit = rows.find(row => row.unitId === selected);
        renderDetails({
          ...snapshot,
          scorecards: unit ? [unit] : [],
          decisionBriefs: unit ? (snapshot.decisionBriefs || []).filter(row => row.unitId === unit.unitId) : [],
          capital: { ...snapshot.capital, envelopes: unit ? (snapshot.capital?.envelopes || []).filter(row => row.unitId === unit.unitId) : [] },
        });
        if (!unit) {
          for (const id of ["capital-envelopes", "decision-briefs"]) byId(id)?.replaceChildren();
          byId("portfolio-scorecards")?.replaceChildren(element("p", "empty", "Select a matching unit to inspect its records."));
        }
      }
      function filterChanged() {
        state = byId("unit-state-filter")?.value || "all";
        attention = byId("unit-attention-filter")?.value || "all";
        if (!snapshot) return;
        if (!visible().some(unit => unit.unitId === selected)) {
          selected = visible()[0]?.unitId ?? null;
          note = selected ? "Selection changed to the first unit matching your filters." : "Selection cleared: no matching units.";
        } else note = "";
        writeSelection(); render();
      }
      byId("unit-state-filter")?.addEventListener("change", filterChanged);
      byId("unit-attention-filter")?.addEventListener("change", filterChanged);
      function renderDetails(portfolio) {
        const capital = portfolio.capital || {};
        const effort = byId("operating-effort");
        if (effort) {
          effort.replaceChildren();
          const snapshot = portfolio.effort;
          if (!snapshot) effort.append(element("p", "empty", "Operating effort is unavailable."));
          else {
            effort.append(element("p", "muted", `${snapshot.totalEntries} recorded entries · ${human(snapshot.since)} through ${human(snapshot.through)} UTC`));
            if (!snapshot.totalEntries) effort.append(element("p", "empty", "No effort entries were recorded in this window. This does not mean no work took place."));
            for (const unit of snapshot.units || []) {
              if (!unit.entries) continue;
              const hours = Math.floor(unit.minutes / 60), minutes = unit.minutes % 60;
              effort.append(element("p", "", `${human(unit.name)} · ${hours}h ${minutes}m · ${unit.entries} ${unit.entries === 1 ? "entry" : "entries"}`));
            }
          }
        }
        text(byId("envelope-total"), `${amount(capital.totalPlanningEnvelopeUsdc)} USDC planning total`);
    const envelopes = byId("capital-envelopes");
    if (envelopes) {
      envelopes.replaceChildren();
      if (!capital.envelopes?.length) envelopes.append(element("p", "empty", "No unit planning envelopes are configured."));
      for (const item of capital.envelopes || []) {
        const card = element("article", item.overEnvelope ? "envelope over" : "envelope");
        const head = element("div", "envelope-head");
        head.append(element("strong", "", "Planning envelope"), element("span", "tag", percent(item.portfolioSharePct) + " of envelopes"));
        const meter = element("div", "envelope-meter"), fill = element("span", "");
        fill.style.width = `${Math.min(100, Math.max(0, Number(item.utilizationPct || 0)))}%`; meter.append(fill);
        card.append(head, element("p", "envelope-value", `${amount(item.spentUsdc)} / ${amount(item.envelopeUsdc)} USDC`), element("p", "muted", "Recorded spend / planning ceiling · not available cash"), meter, element("small", "muted", item.utilizationPct === null ? "No configured ceiling" : `${percent(item.utilizationPct)} used · ${amount(item.remainingUsdc)} USDC remaining in plan${item.overEnvelope ? " · over envelope" : ""}`));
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
        const links = element("nav", "unit-record-links");
        links.setAttribute?.("aria-label", `${unit.name} supporting records`);
        for (const [label, route] of [["Audit events", "activity/audit/unit/"], ["Autonomy runs", "activity/runs/unit/"], ["Evidence", "evidence/unit/"]]) {
          const link = element("a", "", label); link.href = "#" + route + encodeURIComponent(unit.unitId); links.append(link);
        }
        card.append(links, element("small", "muted", "Links filter the loaded history, not all historical records."));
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
        head.append(element("h3", "", "Decision brief"), element("span", brief.prompt === "consider_pausing" ? "status stopped" : "status", human(brief.prompt)));
        card.append(head, element("p", "brief-reason", brief.reason));
        const change = brief.sinceReview;
        const delta = change?.delta || {};
        const deltaText = change ? `Since ${human(change.period)} review: ${delta.earnRecords || 0} earnings · ${delta.completedProposals || 0} completions · ${delta.activeArtifacts || 0} active artifacts · ${delta.openWork || 0} open work · ${delta.successfulRequests || 0} successful requests (net count changes)` : "No prior review baseline";
        card.append(element("p", "brief-change", deltaText));
        const effort = brief.effort;
        if (effort) {
          const effortText = effort.entries
            ? `Recorded owner time: ${Math.floor(effort.minutes / 60)}h ${effort.minutes % 60}m across ${effort.entries} ${effort.entries === 1 ? "entry" : "entries"} · latest ${effort.windowDays} days`
            : `Recorded owner time: no entries in the latest ${effort.windowDays} days; this does not mean no work took place.`;
          card.append(element("p", "brief-change", effortText));
        }
        const milestone = brief.currentMilestone;
        if (!portfolio.scorecards.some(unit => unit.review)) card.append(element("p", "brief-milestone", milestone ? `Next milestone: ${milestone.description} · ${milestone.outcome ? human(milestone.outcome) : "Open"} · review by ${day(milestone.nextReviewAt)}` : "Next milestone: not yet recorded"));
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
      }
      return {
        update(value) {
          snapshot = value;
          const requested = fromHash();
          if (requested) { syncHash(); return; }
          if (!visible().some(unit => unit.unitId === selected)) selected = visible()[0]?.unitId ?? null;
          writeSelection(); render();
        },
        syncHash,
        clear(message) {
          snapshot = null; selected = null;
          for (const id of ["unit-list", "portfolio-scorecards", "capital-envelopes", "decision-briefs", "capital-doctrine", "operating-effort"]) byId(id)?.replaceChildren(element("p", "empty", message));
          if (byId("unit-list-count")) byId("unit-list-count").textContent = "Unavailable";
          if (byId("unit-selection-note")) byId("unit-selection-note").textContent = "";
        },
      };
    },
  };
})();
