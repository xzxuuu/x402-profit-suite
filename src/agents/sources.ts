const ALLOWED_HOSTS = new Set([
  "api.github.com",
  "api.coingecko.com",
  "api.dexscreener.com",
  "www.task-bounty.com",
  "mainnet.base.org",
  "api.mainnet-beta.solana.com",
  "api.devnet.solana.com",
]);

export const ALLOWLISTED_SOURCE_HOSTS = [...ALLOWED_HOSTS].sort();

export function assertAllowlistedSource(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error("source is not an allowlisted HTTPS read-only endpoint");
  return url;
}

export async function readAllowlistedJson(raw: string, timeoutMs = 8_000, fetcher: typeof fetch = globalThis.fetch): Promise<unknown> {
  const url = assertAllowlistedSource(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { redirect: "error", signal: controller.signal, headers: { "user-agent": "being-human-holdings/0.2", accept: "application/json" } });
    if (response.status >= 300 && response.status < 400) throw new Error("source redirect refused");
    if (!response.ok) throw new Error(`source HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("source response is too large");
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

function boundedValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[DEPTH_LIMIT]";
  if (typeof value === "string") return value.slice(0, 2_000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => boundedValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 200).map(([key, item]) => [key.slice(0, 120), boundedValue(item, depth + 1)]));
  }
  return String(value).slice(0, 200);
}

/** Fetch, normalize, hash, and persist an allowlisted read as evidence. */
export async function readAllowlistedSnapshot(raw: string, schemaVersion = "source-v1", timeoutMs = 8_000, fetcher: typeof fetch = globalThis.fetch) {
  const url = assertAllowlistedSource(raw);
  const value = boundedValue(await readAllowlistedJson(raw, timeoutMs, fetcher));
  const data = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { value };
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json, "utf8") > 64 * 1024) throw new Error("normalized source snapshot is too large");
  const { putSourceSnapshot } = await import("../kernel/snapshots.js");
  return putSourceSnapshot(`${url.origin}${url.pathname}`, data, schemaVersion);
}
