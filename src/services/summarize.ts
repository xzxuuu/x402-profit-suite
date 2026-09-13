import dns from "node:dns/promises";

// GET /api/summarize?url= — fetch a page, strip HTML, return extractive summary.
// SSRF-guarded: blocks private/loopback/link-local/metadata targets on every
// hop (initial + up to 3 manual redirects). Price: $0.03

function v4Public(ip: string): boolean {
  const p = ip.split(".");
  if (p.length !== 4) return false;
  // Reject leading-zero parts: OS resolvers may read them as octal (0177 == 127).
  if (p.some((s) => !/^(0|[1-9]\d{0,2})$/.test(s))) return false;
  const n = p.map(Number);
  if (n.some((x) => !(x >= 0 && x <= 255))) return false;
  const [a, b] = n;
  if (a === 10) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 127) return false;
  if (a === 169 && b === 254) return false; // cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 192 && (b === 0 || b === 2)) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0 && n[2] === 113) return false;
  if (a === 0) return false;
  if (a >= 224) return false; // multicast + reserved + class E
  return true;
}

function v6Public(ip: string): boolean {
  // ip: normalized, no brackets, no zone, lowercase
  if (ip === "::1" || ip === "::") return false;
  const head = ip.split(":")[0] || "";
  const h = parseInt(head, 16);
  if (Number.isNaN(h)) return false;
  if ((h & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((h & 0xfe00) === 0xfc00) return false; // fc00::/7 unique-local
  if ((h & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (ip.startsWith("::ffff:")) return v4Public(ip.slice(7)); // mapped v4
  if (h === 0x0064 && ip.startsWith("64:ff9b:")) return false; // well-known prefix
  if (h === 0x2001 && ip.startsWith("2001:db8:")) return false; // documentation
  if (ip.startsWith("100::")) return false; // discard
  return true;
}

function normalizeHost(hostname: string): string {
  let h = hostname.toLowerCase();
  if (h.endsWith(".")) h = h.slice(0, -1);
  const pct = h.indexOf("%"); // IPv6 zone id — never valid for our fetches
  if (pct >= 0) h = h.slice(0, pct);
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1); // bracketed literal
  return h;
}

async function assertPublicHost(hostname: string) {
  const clean = normalizeHost(hostname);
  if (clean === "localhost") throw new Error("private target blocked");
  // Always resolve and check the RESULT: kills octal/hex/decimal literal
  // ambiguity (OS may read 0177.0.0.1 as 127.0.0.1) and bracket tricks.
  let addrs: string[];
  try {
    addrs = (await dns.lookup(clean, { all: true, verbatim: true })).map((a) => a.address.toLowerCase());
  } catch {
    throw new Error("dns failed");
  }
  if (!addrs.length) throw new Error("dns failed");
  for (const ip of addrs) {
    const ok = ip.includes(":") ? v6Public(ip) : v4Public(ip);
    if (!ok) throw new Error("private target blocked");
  }
}

export async function summarizeUrl(url: string, parentSignal?: AbortSignal) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("invalid url param");
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("only http(s) allowed");
  if (parentSignal?.aborted) throw new Error("batch deadline exceeded");
  let html = "";
  let current = u;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicHost(current.hostname);
    if (parentSignal?.aborted) throw new Error("batch deadline exceeded");
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    parentSignal?.addEventListener("abort", onAbort, { once: true });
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
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes.byteLength > 2_000_000) throw new Error("page too large");
        html = new TextDecoder().decode(bytes);
      }
      break;
    } finally {
      clearTimeout(t);
      parentSignal?.removeEventListener("abort", onAbort);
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
