import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { recordEarn } from "./ledger.js";

// Contest intake: ONE active contest at a time, time-boxed, with disclosure log.
// Usage:
//   npm run contest -- add <platform> <name> <prizeUsdc> <endsYYYY-MM-DD>
//   npm run contest -- list
//   npm run contest -- close <id> <won|scoreless|skipped> [payoutUsdc]
export interface Contest {
  id: string; platform: string; name: string; prizeUsdc: number;
  addedAt: string; ends: string; status: "active" | "won" | "scoreless" | "skipped";
  closedAt?: string; payoutUsdc?: number; disclosure?: string;
}

const PATH = new URL("../data/contests.json", import.meta.url);

function load(): Contest[] {
  try {
    mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  } catch {}
  if (!existsSync(PATH)) {
    writeFileSync(PATH, "[]");
    return [];
  }
  return JSON.parse(readFileSync(PATH, "utf-8")) as Contest[];
}
const save = (c: Contest[]) => writeFileSync(PATH, JSON.stringify(c, null, 2));

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  const all = load();
  if (cmd === "add") {
    const [platform, name, prizeStr, ends] = a;
    if (!platform || !name || !prizeStr || !ends) throw new Error("usage: add <platform> <name> <prizeUsdc> <endsYYYY-MM-DD>");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ends)) throw new Error("ends must be YYYY-MM-DD");
    const open = all.find((c) => c.status === "active");
    if (open) throw new Error(`one-at-a-time: close active contest ${open.id} (${open.name}) first`);
    const id = `${platform}-${Date.now().toString(36)}`;
    all.push({ id, platform, name, prizeUsdc: Number(prizeStr), addedAt: new Date().toISOString(), ends, status: "active" });
    save(all);
    console.log(`intake ${id} | ${platform} | ${name} | $${prizeStr} | ends ${ends}`);
  } else if (cmd === "list") {
    for (const c of all) {
      console.log(`${c.status.toUpperCase()} ${c.id} | ${c.platform} | ${c.name} | $${c.prizeUsdc} | ends ${c.ends}${c.payoutUsdc ? ` | paid $${c.payoutUsdc}` : ""}`);
    }
    if (!all.length) console.log("(no contests — recon first: npm run recon)");
  } else if (cmd === "close") {
    const [id, outcome, payoutStr] = a;
    const c = all.find((x) => x.id === id && x.status === "active");
    if (!c) throw new Error(`no active contest ${id}`);
    if (!["won", "scoreless", "skipped"].includes(outcome)) throw new Error("outcome: won|scoreless|skipped");
    const payout = Number(payoutStr ?? 0);
    c.status = outcome as Contest["status"];
    c.closedAt = new Date().toISOString();
    c.payoutUsdc = payout;
    c.disclosure = `${c.platform}/${c.name}: ${outcome}${payout ? `, $${payout} to ledger (bounties)` : ", no payout"}`;
    save(all);
    if (outcome === "won" && payout > 0) {
      recordEarn("bounty", payout, `${c.platform} ${c.name}`, "bounties");
      console.log(`closed ${id} WON $${payout} → ledger (bounties). ${summaryLine()}`);
    } else {
      console.log(`closed ${id} ${outcome}. ${outcome === "scoreless" ? "Scoreless count matters: 2 in a row = 1-quarter pause." : ""}`);
    }
  } else {
    console.log("usage: npm run contest -- add|list|close ...");
  }
}

function summaryLine(): string {
  const all = load();
  const scoreless = all.filter((c) => c.status === "scoreless").length;
  return `contests: ${all.length} total, ${scoreless} scoreless.`;
}

main().catch((e) => {
  console.error("contest error:", (e as Error).message);
  process.exit(1);
});
