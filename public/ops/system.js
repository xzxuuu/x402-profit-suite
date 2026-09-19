(() => {
  "use strict";
  globalThis.BHSystem = {
    create({ byId, element, human, day }) {
      return {
        connection(phase, receipts = {}, results = {}, writeMode = false) {
          const target = byId("system-connection"); if (!target) return;
          target.replaceChildren();
          const ready = phase === "settled" && results.overview && results.proposals && !results.overview.error && !results.proposals.error;
          const mode = phase === "signed-out" ? "Sign-in required" : phase === "refreshing" ? "Refreshing · actions disabled" : !ready ? "Partial or unavailable data · actions disabled" : writeMode ? "Local decisions enabled" : "Read-only workspace";
          target.append(element("h3", "", mode));
          for (const [key, label] of [["overview", "Company data"], ["proposals", "Proposals"]]) {
            const received = receipts[key]?.at;
            const status = phase === "signed-out" ? "Cleared — sign in again" : phase === "refreshing" ? "Refreshing" : !results[key] || results[key].error ? "Unavailable — refresh to retry" : "Loaded";
            const row = element("div", "system-receipt");
            row.append(element("strong", "", label), element("span", "", status));
            if (phase !== "signed-out") row.append(element("small", "muted", received ? `Last received ${received.replace("T", " ").replace("Z", " UTC")}` : "No successful receipt in this session"));
            target.append(row);
          }
          target.append(element("p", "muted", "Receipt times describe this browser session, not evidence verification, service health, or quote freshness. Refresh data above to retry. No background polling."));
        },
        update(value) {
          const boundaries = byId("workspace-boundaries");
          if (boundaries) {
            boundaries.replaceChildren();
            if (!value.workspaceBoundaries?.length) boundaries.append(element("p", "empty", "Operating boundary data is unavailable."));
            for (const boundary of value.workspaceBoundaries || []) {
              const card = element("article", "boundary-card"), head = element("div", "boundary-head");
              head.append(element("small", "", boundary.label), element("span", boundary.tone === "guarded" ? "status stopped" : "status", boundary.state));
              card.append(head, element("p", "muted", boundary.detail)); boundaries.append(card);
            }
          }
          const notes = byId("build-notes");
          if (notes) {
            notes.replaceChildren();
            if (!value.buildNotes?.length) notes.append(element("p", "empty", "No shipped increments have been recorded yet."));
            for (const note of value.buildNotes || []) {
              const card = element("details", "inspection-record"), areas = element("div", "note-areas");
              card.append(element("summary", "", note.title), element("p", "muted", `${day(note.shippedAt + "T12:00:00Z")} · ${note.commit}`), element("p", "", note.summary));
              for (const area of note.areas || []) areas.append(element("span", "tag", human(area)));
              card.append(areas); notes.append(card);
            }
          }
        },
      };
    },
  };
})();
