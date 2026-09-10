// GET /api/summarize?url= — fetch a page, strip HTML, return extractive summary.
// No paid deps: works offline; upgrade to LLM later. Price: $0.03
export async function summarizeUrl(url: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("invalid url param");
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("only http(s) allowed");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  let html = "";
  try {
    const r = await fetch(u.toString(), { signal: ctrl.signal, headers: { "user-agent": "x402-profit-suite/0.1" } });
    if (!r.ok) throw new Error(`fetch ${r.status}`);
    html = await r.text();
  } finally {
    clearTimeout(t);
  }
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 12000);
  const sentences = text.match(/[^.!?]+[.!?]/g) ?? [text.slice(0, 500)];
  const top = sentences.slice(0, 5).map((s) => s.trim());
  return {
    url: u.toString(),
    title: (html.match(/<title>(.*?)<\/title>/i)?.[1] ?? u.hostname).trim(),
    summary: top.join(" "),
    keyPoints: top.slice(0, 3),
    chars: text.length,
  };
}
