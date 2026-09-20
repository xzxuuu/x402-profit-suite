import { meterSummary } from "./meter.js";
import { listRecords, newRecordId, putRecord, updateRecord } from "./kernel/records.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { assertUnitOperational } from "./kernel/unit-state.js";

// Labs loop: 2-week paper incubation. Graduate at 20 paid calls; kill fast otherwise.
export const GRADUATE_CALLS = 20;
export const INCUBATE_DAYS = 14;

export interface Proposal {
  id: string; name: string; hypothesis: string; routes: string[];
  createdAt: string; status: "incubating" | "graduated" | "killed";
  decidedAt?: string; paidCalls?: number; note?: string;
}

const COLLECTION = "labs";

function load(): Proposal[] {
  return listRecords<Proposal>(COLLECTION).map((record) => record.value);
}

function ageDays(p: Proposal): number {
  return Math.floor((Date.now() - Date.parse(p.createdAt)) / 864e5);
}

export function evaluate(p: Proposal): { verdict: "GRADUATE" | "KILL-age" | "INCUBATE"; paidCalls: number } {
  const meter = meterSummary();
  const paidCalls = p.routes.reduce((a, r) => a + (meter.byRoute[r]?.ok ?? 0), 0);
  if (paidCalls >= GRADUATE_CALLS) return { verdict: "GRADUATE", paidCalls };
  if (ageDays(p) >= INCUBATE_DAYS) return { verdict: "KILL-age", paidCalls };
  return { verdict: "INCUBATE", paidCalls };
}

export function propose(name: string, hypothesis: string, routes: string[]): Proposal {
  assertUnitOperational("labs");
  if (!name || !hypothesis || routes.length === 0) throw new Error("name + hypothesis + routes required");
  const proposal: Proposal = { id: newRecordId("lab"), name, hypothesis, routes, createdAt: new Date().toISOString(), status: "incubating" };
  putRecord(COLLECTION, proposal.id, proposal);
  return proposal;
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "propose") {
    const [name, hypothesis, routesCsv] = a;
    const p = propose(name ?? "", hypothesis ?? "", (routesCsv ?? "").split(",").map((s) => s.trim()).filter(Boolean));
    console.log(`proposal ${p.id} INCUBATING — graduates at ${GRADUATE_CALLS} paid calls, dies at ${INCUBATE_DAYS} days without them.\n  hypothesis: ${p.hypothesis}`);
  } else if (cmd === "list") {
    const all = load();
    for (const p of all) {
      const e = p.status === "incubating" ? evaluate(p) : null;
      console.log(`${p.status.toUpperCase()} ${p.id} :: ${p.name} :: routes [${p.routes.join(", ")}]${e ? ` :: ${e.verdict} (${e.paidCalls}/${GRADUATE_CALLS} calls, day ${ageDays(p)}/${INCUBATE_DAYS})` : ""}`);
    }
    if (!all.length) console.log("(no proposals — propose the next experiment)");
  } else if (cmd === "check") {
    assertUnitOperational("labs");
    for (const p of load().filter((x) => x.status === "incubating")) {
      const e = evaluate(p);
      if (e.verdict === "GRADUATE") {
        updateRecord<Proposal>(COLLECTION, p.id, (current) => ({ ...current, status: "graduated", decidedAt: new Date().toISOString(), paidCalls: e.paidCalls, note: `graduated: ${e.paidCalls} paid calls prove demand — promote to unit` }));
        console.log(`GRADUATE ${p.id} (${p.name}) — ${e.paidCalls} paid calls. Promote to a unit.`);
      } else if (e.verdict === "KILL-age") {
        updateRecord<Proposal>(COLLECTION, p.id, (current) => ({ ...current, status: "killed", decidedAt: new Date().toISOString(), paidCalls: e.paidCalls, note: `killed: ${e.paidCalls}/${GRADUATE_CALLS} calls in ${INCUBATE_DAYS}d — fast kill is a win` }));
        console.log(`KILL ${p.id} (${p.name}) — ${e.paidCalls} calls in ${INCUBATE_DAYS} days. Archived, no sunk cost.`);
      } else {
        console.log(`INCUBATE ${p.id} (${p.name}) — ${e.paidCalls}/${GRADUATE_CALLS} calls, day ${ageDays(p)}/${INCUBATE_DAYS}.`);
      }
    }
  } else if (cmd === "kill") {
    assertUnitOperational("labs");
    const [id, ...reason] = a;
    const p = load().find((x) => x.id === id && x.status === "incubating");
    if (!p) throw new Error(`no incubating proposal ${id}`);
    updateRecord<Proposal>(COLLECTION, id, (current) => ({ ...current, status: "killed", decidedAt: new Date().toISOString(), note: `manual kill: ${reason.join(" ") || "no reason given"}` }));
    console.log(`KILL ${id} — manual. Fast kills are wins.`);
  } else {
    console.log("usage: npm run labs -- propose|list|check|kill ...");
  }
}

if (process.argv[1]?.endsWith("labs.ts")) {
  main().catch((e) => {
    console.error("labs error:", safeErrorMessage(e));
    process.exit(1);
  });
}
