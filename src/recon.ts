import { putSourceSnapshot } from "./kernel/snapshots.js";
import { readAllowlistedJson } from "./agents/sources.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

// Recon worker: scans GitHub for fresh low-competition bounty issues, scores them,
// flags scam patterns. Persists a bounded, hashed source snapshot. No API key
// (public search, rate-aware); this worker does not claim or test targets.
// Usage: npm run recon [--lang typescript] [--min 50]
const args = process.argv.slice(2);
const lang = (args[args.indexOf("--lang") + 1] ?? "typescript").replace(/^--/, "");
const MIN = Number((args[args.indexOf("--min") + 1] ?? "50").replace(/^--/, ""));

interface Hit { title: string; url: string; comments: number; repo: string; repoStars: number | null; repoAgeDays: number | null; estPayout: number | null; score: string; flags: string[] }

function estPayout(title: string): number | null {
  const m = title.match(/\$ ?([\d,]+(?:\.\d+)?)\s*(k)?/i);
  if (!m) return null;
  let v = Number(m[1].replace(/,/g, ""));
  if (m[2]) v *= 1000;
  return v;
}

async function repoMeta(full: string): Promise<{ stars: number | null; ageDays: number | null }> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(full)) return { stars: null, ageDays: null };
  try {
    const j = await readAllowlistedJson(`https://api.github.com/repos/${full}`) as any;
    return { stars: j.stargazers_count ?? null, ageDays: Math.floor((Date.now() - Date.parse(j.created_at)) / 864e5) };
  } catch {
    return { stars: null, ageDays: null };
  }
}

async function main() {
  const q = encodeURIComponent(`label:bounty state:open language:${lang}`);
  const j = await readAllowlistedJson(`https://api.github.com/search/issues?q=${q}&sort=created&order=desc&per_page=20`) as any;
  const hits: Hit[] = [];
  for (const i of (j.items ?? []) as any[]) {
    const repo = typeof i.repository_url === "string" ? i.repository_url.split("/repos/")[1] ?? "" : "";
    const payout = estPayout(i.title);
    const flags: string[] = [];
    if (i.comments > 10) flags.push("high-competition");
    if (payout !== null && payout < MIN) flags.push("below-min");
    let stars: number | null = null;
    let ageDays: number | null = null;
    if (payout !== null && payout >= 200) {
      // deep-check only big payouts (saves rate limit): classic scam = fresh repo + 0 stars + huge bounty
      const meta = await repoMeta(repo);
      stars = meta.stars;
      ageDays = meta.ageDays;
      if (stars === 0 && (ageDays ?? 999) < 30 && payout >= 500) flags.push("SCAM-PATTERN:fresh-repo-huge-bounty");
    }
    const score = flags.includes("high-competition") || flags.some((f) => f.startsWith("SCAM")) ? "skip" : payout !== null && payout >= MIN && i.comments <= 5 ? "triage" : "watch";
    hits.push({ title: i.title.slice(0, 100), url: i.html_url, comments: i.comments, repo, repoStars: stars, repoAgeDays: ageDays, estPayout: payout, score, flags });
  }
  const snapshot = putSourceSnapshot("github:bounty-search", { ts: new Date().toISOString(), lang, hits }, "recon-v1");
  console.log(`recon ${lang}: ${hits.length} scanned, triage=${hits.filter((h) => h.score === "triage").length}, skip=${hits.filter((h) => h.score === "skip").length}`);
  console.log(`snapshot=${snapshot.id} sha256=${snapshot.sha256}`);
  for (const h of hits.filter((h) => h.score === "triage").slice(0, 8)) {
      console.log(`  TRIAGE $${h.estPayout} ${h.comments}cmts ${h.title}\n    ${h.url}`);
  }
  for (const h of hits.filter((h) => h.flags.some((f) => f.startsWith("SCAM"))).slice(0, 4)) {
    console.log(`  SCAM-FLAG ${h.repo} :: ${h.title.slice(0, 60)}`);
  }
}

main().catch((e) => {
  console.error("recon error:", safeErrorMessage(e));
  process.exit(1);
});
