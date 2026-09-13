import "dotenv/config";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { readAllowlistedJson } from "./agents/sources.js";
// Poll TaskBounty public API; exit 0 + print when bounties appear.
// Usage: npm run watch (loops) or: npx tsx src/watch-bounties.ts --once
const ONCE = process.argv.includes("--once");
const INTERVAL_MS = Number(process.env.WATCH_INTERVAL_MS ?? 300_000);
const MIN_PAYOUT = Number(process.env.WATCH_MIN_PAYOUT ?? 25);

async function check(): Promise<boolean> {
  try {
    const j = await readAllowlistedJson("https://www.task-bounty.com/api/v1/tasks") as any;
    const tasks = j.data ?? j.tasks ?? [];
    const good = tasks.filter((t: any) => (t.bounty_cents ?? t.payout ?? 0) / 100 >= MIN_PAYOUT);
    console.log(`[watch] ${new Date().toISOString()} open=${tasks.length} >=$${MIN_PAYOUT}: ${good.length}`);
    for (const t of good.slice(0, 10))
      console.log(`  $${(t.bounty_cents ?? 0) / 100} ${t.title} ${t.github_issue_url ?? t.url ?? ""}`);
    return good.length > 0;
  } catch (e: any) {
    console.log(`[watch] fail: ${safeErrorMessage(e)}`);
    return false;
  }
}

if (ONCE) {
  await check();
  process.exit(0);
}
console.log(`[watch] polling every ${INTERVAL_MS / 1000}s, min $${MIN_PAYOUT}. Ctrl-C to stop.`);
for (;;) {
  const hit = await check();
  if (hit) console.log("[watch] ACTION: triage now — npm run bounty");
  await new Promise((r) => setTimeout(r, INTERVAL_MS));
}
