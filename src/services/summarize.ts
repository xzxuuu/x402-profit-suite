import dns from "node:dns/promises";

// GET /api/summarize?url= — fetch a page, strip HTML, return extractive summary.
// SSRF-guarded: blocks private/loopback/link-local/metadata targets on every
// hop (initial + up to 3 manual redirects). Price: $0.03

function v4Public(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return false;
  const [a, b] = p;
  if (a === 10) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 127) return false;
  if (a === 169 && b === 254) return false; // cloud metadata
  if (a >= 224) return false; // multicast + reserved + class E
  if (a === 0) return false;
  return true;
}

function ipPublic(ip: string): boolean {
  const low = ip.toLowerCase();
  if (low === "::1" || low === "::") return false;
  if (low.startsWith("fe80:") || low.startsWith("fec0:") || low.startsWith("fc") || low.startsWith("fd")) return false;
  if (low.startsWith("::ffff:")) return v4Public(low.slice(7));
  if (low.includes(":")) return true; // global unicast IPv6
  return v4Public(low);
}

async function assertPublicHost(hostname: string) {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  if (clean === "localhost") throw new Error("private target blocked");
  if (ipPublic(clean)) {
    if (!ipPublic(clean)) throw new Error("private target blocked");
    return;
  }
  let addrs: string[];
  try {
    addrs = (await dns.lookup(clean, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    throw new Error("dns failed");
  }
  if (!addrs.length || !addrs.every(ipPublic)) throw new Error("private target blocked");
}

export async function summarizeUrl(url: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("invalid url param");
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("only http(s) allowed");
  let html = "";
  let current = u;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicHost(current.hostname);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(current.toString(), {
        signal: ctrl.signal,
        redirect: "manual",
        headers: { "user-agent": "x402-profit-suite/0.1" },
      });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        current = new URL(r.headers.get("location")!, current);
        if (!["http:", "https:"].includes(current.protocol)) throw new Error("bad redirect");
        continue;
      }
      if (!r.ok) throw new Error(`fetch ${r.status}`);
      // Cap downloads at 2MB (reader-level, before text assembly)
      const reader = r.body?.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 2_000_000) {
            try {
              await reader.cancel();
            } catch {}
            throw new Error("page too large");
          }
          chunks.push(value);
        }
        html = Buffer.concat(chunks).toString("utf-8");
      } else {
        html = await r.text();
      }
      break;
    } finally {
      clearTimeout(t);
    }
  }
  if (!html) throw new Error("too many redirects");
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
