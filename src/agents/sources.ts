const ALLOWED_HOSTS = new Set([
  "api.github.com",
  "api.coingecko.com",
  "api.dexscreener.com",
  "www.task-bounty.com",
  "mainnet.base.org",
  "api.mainnet.solana.com",
  "api.mainnet-beta.solana.com",
  "api.devnet.solana.com",
]);

export const ALLOWLISTED_SOURCE_HOSTS = [...ALLOWED_HOSTS].sort();
const MAX_SOURCE_RESPONSE_BYTES = 2 * 1024 * 1024;

export function assertAllowlistedSource(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error("source is not an allowlisted HTTPS read-only endpoint");
  return url;
}

export async function readAllowlistedJson(raw: string, timeoutMs = 8_000, fetcher: typeof fetch = globalThis.fetch): Promise<unknown> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 30_000) throw new Error("source timeout is outside the allowed range");
  const url = assertAllowlistedSource(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try { response = await fetcher(url, { redirect: "error", signal: controller.signal, headers: { "user-agent": "being-human-holdings/0.2", accept: "application/json" } }); }
    catch { throw new Error(controller.signal.aborted ? "source request timed out" : "source request failed"); }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new Error("source redirect refused");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`source HTTP ${response.status}`);
    }
    const contentLength = response.headers.get("content-length");
    if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_SOURCE_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new Error("source response is too large");
    }
    if (!response.body) throw new Error("source response body is unavailable");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > MAX_SOURCE_RESPONSE_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error("source response is too large");
        }
        chunks.push(part.value);
      }
    } catch (error) {
      if (error instanceof Error && error.message === "source response is too large") throw error;
      if (controller.signal.aborted) throw new Error("source request timed out");
      throw new Error("source response could not be read");
    }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { throw new Error("source response is not valid UTF-8"); }
    try { return JSON.parse(text) as unknown; }
    catch { throw new Error("source response is not valid JSON"); }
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
