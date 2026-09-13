import "dotenv/config";
import { safeErrorMessage } from "./kernel/log-safe.js";
// Bounty hunter: triage TaskBounty-style + frantic-board work without burning hours.
// Default: discovery + scoring only. --claim <id> to print the claim checklist.
const SOURCES = [
  "https://www.task-bounty.com/for-agents",
  "https://github.com/auscaster/frantic-board",
];

interface Candidate { id: string; title: string; payout: number; lang: string; effortMin: number; url: string }

function score(c: Candidate): number {
  // $ per hour, penalize unknown effort
  return c.payout / Math.max(c.effortMin / 60, 0.5);
}

async function main() {
  const args = process.argv.slice(2);
  console.log("[bounty] sources:");
  for (const s of SOURCES) console.log("  -", s);
  console.log("\n[bounty] Next actions (manual, ~10 min):");
  console.log("  1. Open TaskBounty board, filter lang=typescript/python min=$25");
  console.log("  2. Pick top $/hr with tests present; clone with 1h-expiry URL if given");
  console.log("  3. Register explicit authorization and stay inside its exact scope before any testing");
  console.log("  4. Human-review and submit only through a configured, allowlisted connector");
  console.log("\n[bounty] Scoring rubric: payout / max(effortHrs,0.5). Skip anything < $30/hr,");
  console.log("  skip no-test repos, skip KYCless token payouts with no escrow.");
  const claim = args[args.indexOf("--claim") + 1];
  if (claim) {
    console.log(`\n[bounty] CLAIM CHECKLIST for ${claim}:`);
    console.log("  [ ] repro script passes before fix");
    console.log("  [ ] minimal diff, no drive-by refactors");
    console.log("  [ ] tests pass locally (record command + output)");
    console.log("  [ ] PR links issue, states payout address (Base USDC)");
  }
  // Example candidates to replace with live board picks:
  const examples: Candidate[] = [
    { id: "tb_example_pagination", title: "Fix off-by-one in pagination", payout: 42, lang: "typescript", effortMin: 45, url: SOURCES[0] },
  ];
  console.log("\n[bounty] example scoring:");
  for (const c of examples) console.log(`  $${c.payout} ${c.title} -> $${score(c).toFixed(0)}/hr`);
}

main().catch((error) => {
  console.error("bounty error:", safeErrorMessage(error));
  process.exit(1);
});
