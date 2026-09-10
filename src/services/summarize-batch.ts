import { summarizeUrl } from "./summarize.js";
// POST /api/summarize-batch { urls: string[] } — up to 10 URLs. Price: $0.10
export async function summarizeBatch(urls: unknown) {
  if (!Array.isArray(urls) || urls.length === 0 || urls.length > 10)
    throw new Error("body.urls must be 1-10 urls");
  const out = [];
  for (const u of urls.slice(0, 10)) {
    try {
      out.push({ ...(await summarizeUrl(String(u))) });
    } catch (e: any) {
      out.push({ url: String(u), error: e.message ?? "failed" });
    }
  }
  const takeaways = out
    .filter((r: any) => !r.error)
    .map((r: any) => r.summary)
    .join(" ")
    .slice(0, 1500);
  return { count: out.length, results: out, combined: takeaways };
}
