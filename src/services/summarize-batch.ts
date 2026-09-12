import { summarizeUrl } from "./summarize.js";
// POST /api/summarize-batch { urls: string[] } — up to 10 URLs. Price: $0.10
export async function summarizeBatch(urls: unknown) {
  if (!Array.isArray(urls) || urls.length === 0 || urls.length > 10)
    throw new Error("body.urls must be 1-10 urls");
  // Aggregate wall-clock deadline for the whole batch (Codex #11).
  const batch = new AbortController();
  const batchTimer = setTimeout(() => batch.abort(), 60_000);
  const out = [];
  try {
    for (const u of urls.slice(0, 10)) {
      try {
        out.push({ ...(await summarizeUrl(String(u), batch.signal)) });
      } catch (e: any) {
        out.push({ url: String(u), error: e.message ?? "failed" });
      }
    }
  } finally {
    clearTimeout(batchTimer);
  }
  const takeaways = out
    .filter((r: any) => !r.error)
    .map((r: any) => r.summary)
    .join(" ")
    .slice(0, 1500);
  return { count: out.length, results: out, combined: takeaways };
}
