import { recordEarn, summary, loadLedger } from "./ledger.js";
import { listRecords, newRecordId, putRecord, updateRecord } from "./kernel/records.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

// Contest intake: one active contest at a time, time-boxed, with disclosure log.
export interface Contest {
  id: string; platform: string; name: string; prizeUsdc: number;
  addedAt: string; ends: string; status: "active" | "won" | "scoreless" | "skipped";
  closedAt?: string; payoutUsdc?: number; disclosure?: string;
}

const COLLECTION = "contests";

function load(): Contest[] {
  return listRecords<Contest>(COLLECTION).map((record) => record.value);
}

async function main() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "add") {
    const [platform, name, prizeStr, ends] = a;
    if (!platform || !name || !prizeStr || !ends) throw new Error("usage: add <platform> <name> <prizeUsdc> <endsYYYY-MM-DD>");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ends)) throw new Error("ends must be YYYY-MM-DD");
    const prizeUsdc = Number(prizeStr);
    if (!Number.isFinite(prizeUsdc) || prizeUsdc < 0) throw new Error("prizeUsdc must be finite and nonnegative");
    const open = load().find((contest) => contest.status === "active");
    if (open) throw new Error(`one-at-a-time: close active contest ${open.id} (${open.name}) first`);
    const contest: Contest = { id: newRecordId(platform), platform, name, prizeUsdc, addedAt: new Date().toISOString(), ends, status: "active" };
    putRecord(COLLECTION, contest.id, contest);
    console.log(`intake ${contest.id} | ${platform} | ${name} | $${prizeStr} | ends ${ends}`);
  } else if (cmd === "list") {
    const all = load();
    for (const c of all) console.log(`${c.status.toUpperCase()} ${c.id} | ${c.platform} | ${c.name} | $${c.prizeUsdc} | ends ${c.ends}${c.payoutUsdc ? ` | paid $${c.payoutUsdc}` : ""}`);
    if (!all.length) console.log("(no contests — recon first: npm run recon)");
  } else if (cmd === "close") {
    const [id, outcome, payoutStr] = a;
    const current = load().find((contest) => contest.id === id && contest.status === "active");
    if (!current) throw new Error(`no active contest ${id}`);
    if (!["won", "scoreless", "skipped"].includes(outcome ?? "")) throw new Error("outcome: won|scoreless|skipped");
    const payout = Number(payoutStr ?? 0);
    if (!Number.isFinite(payout) || payout < 0) throw new Error("payoutUsdc must be finite and nonnegative");
    const closed = updateRecord<Contest>(COLLECTION, id, (contest) => ({
      ...contest,
      status: outcome as Contest["status"],
      closedAt: new Date().toISOString(),
      payoutUsdc: payout,
      disclosure: `${contest.platform}/${contest.name}: ${outcome}${payout ? `, $${payout} to ledger (bounties)` : ", no payout"}`,
    })).value;
    if (outcome === "won" && payout > 0) {
      recordEarn("bounty", payout, `${closed.platform} ${closed.name}`, "security", `contest:${id}`);
      const scoreless = load().filter((contest) => contest.status === "scoreless").length;
      console.log(`closed ${id} WON $${payout} → ledger (security). contests: ${load().length} total, ${scoreless} scoreless; equity=${summary(loadLedger()).equity}`);
    } else {
      console.log(`closed ${id} ${outcome}. ${outcome === "scoreless" ? "Scoreless count matters: 2 in a row = 1-quarter pause." : ""}`);
    }
  } else {
    console.log("usage: npm run contest -- add|list|close ...");
  }
}

if (process.argv[1]?.endsWith("contest.ts")) {
  main().catch((e) => {
    console.error("contest error:", safeErrorMessage(e));
    process.exit(1);
  });
}
