import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { meterSummary } from "./meter.js";

// Labs loop: 2-week paper incubation. Graduate at 20 paid calls; kill fast otherwise.
// Verdicts come from meter data, not narrative — let the token decide itself ⊙.
// Usage:
//   npm run labs -- propose <name> <hypothesis> <route,route...>
//   npm run labs -- list
//   npm run labs -- check          (auto-verdict per proposal)
//   npm run labs -- kill <id> <reason>
export const GRADUATE_CALLS = 20;
export const INCUBATE_DAYS = 14;

export interface Proposal {
  id: string; name: string; hypothesis: string; routes: string[];
  createdAt: string; status: "incubating" | "graduated" | "killed";
  decidedAt?: string; paidCalls?: number; note?: string;
}

const PATH = new URL("../data/labs.json", import.meta.url);

function load(): Proposal[] {
  try {
    mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  } catch {}
  if (!existsSync(PATH)) {
    writeFileSync(PATH, "[]");
    return [];
  }
  return JSON.parse(readFileSync(PATH, "utf-8")) as Proposal[];
}
const save = (p: Proposal[]) => writeFileSync(PATH, JSON.stringify(p, null, 2));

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

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  const all = load();
  if (cmd === "propose") {
    const [name, hypothesis, routesCsv] = a;
    if (!name || !hypothesis || !routesCsv) throw new Error("usage: propose <name> <hypothesis> <route,route...>");
    const p: Proposal = {
      id: `lab-${Date.now().toString(36)}`, name, hypothesis,
      routes: routesCsv.split(",").map((s) => s.trim()).filter(Boolean),
      createdAt: new Date().toISOString(), status: "incubating",
    };
    all.push(p);
    save(all);
    console.log(`proposal ${p.id} INCUBATING — graduates at ${GRADUATE_CALLS} paid calls, dies at ${INCUBATE_DAYS} days without them.\n  hypothesis: ${hypothesis}`);
  } else if (cmd === "list") {
    for (const p of all) {
      const e = p.status === "incubating" ? evaluate(p) : null;
      console.log(`${p.status.toUpperCase()} ${p.id} :: ${p.name} :: routes [${p.routes.join(", ")}]${e ? ` :: ${e.verdict} (${e.paidCalls}/${GRADUATE_CALLS} calls, day ${ageDays(p)}/${INCUBATE_DAYS})` : ""}`);
    }
    if (!all.length) console.log("(no proposals — propose the next experiment)");
  } else if (cmd === "check") {
    for (const p of all.filter((x) => x.status === "incubating")) {
      const e = evaluate(p);
      if (e.verdict === "GRADUATE") {
        p.status = "graduated";
        p.decidedAt = new Date().toISOString();
        p.paidCalls = e.paidCalls;
        p.note = `graduated: ${e.paidCalls} paid calls prove demand — promote to unit`;
        console.log(`GRADUATE ${p.id} (${p.name}) — ${e.paidCalls} paid calls. Promote to a unit.`);
      } else if (e.verdict === "KILL-age") {
        p.status = "killed";
        p.decidedAt = new Date().toISOString();
        p.paidCalls = e.paidCalls;
        p.note = `killed: ${e.paidCalls}/${GRADUATE_CALLS} calls in ${INCUBATE_DAYS}d — fast kill is a win`;
        console.log(`KILL ${p.id} (${p.name}) — ${e.paidCalls} calls in ${INCUBATE_DAYS}d. Archived, no sunk cost.`);
      } else {
        console.log(`INCUBATE ${p.id} (${p.name}) — ${e.paidCalls}/${GRADUATE_CALLS} calls, day ${ageDays(p)}/${INCUBATE_DAYS}.`);
      }
    }
    save(all);
  } else if (cmd === "kill") {
    const [id, ...reason] = a;
    const p = all.find((x) => x.id === id && x.status === "incubating");
    if (!p) throw new Error(`no incubating proposal ${id}`);
    p.status = "killed";
    p.decidedAt = new Date().toISOString();
    p.note = `manual kill: ${reason.join(" ") || "no reason given"}`;
    save(all);
    console.log(`KILL ${p.id} — manual. Fast kills are wins.`);
  } else {
    console.log("usage: npm run labs -- propose|list|check|kill ...");
  }
}

if (process.argv[1]?.endsWith("labs.ts")) {
  main().catch((e) => {
    console.error("labs error:", (e as Error).message);
    process.exit(1);
  });
}
