import test from "node:test";
import assert from "node:assert/strict";
import { readAllowlistedJson } from "../src/agents/sources.js";

test("public JSON reads require an exact HTTPS allowlisted host and do not follow redirects", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); };
  await assert.rejects(readAllowlistedJson("http://api.coingecko.com/data", 1_000, fetcher), /allowlisted HTTPS/);
  await assert.rejects(readAllowlistedJson("https://user:pass@api.coingecko.com/data", 1_000, fetcher), /allowlisted HTTPS/);
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com.evil.example/data", 1_000, fetcher), /allowlisted HTTPS/);
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data#fragment", 1_000, fetcher), /allowlisted HTTPS/);
  assert.equal(calls, 0);

  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 1_000, async () => new Response("redirect", { status: 302 })), /redirect refused/);
});

test("bounded streaming rejects an oversized response and cancels its body", async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
    cancel() { cancelled = true; },
  }), { status: 200 });
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 1_000, async () => response), /response is too large/);
  assert.equal(cancelled, true);
});

test("timeouts and malformed bodies fail with bounded diagnostics", async () => {
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 50, (_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("transport detail")), { once: true });
  })), /request timed out/);
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 1_000, async () => new Response("not-json")), /not valid JSON/);
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 1_000, async () => new Response(new Uint8Array([0xff]))), /not valid UTF-8/);
  await assert.rejects(readAllowlistedJson("https://api.coingecko.com/data", 1), /timeout is outside/);
});

test("valid allowlisted JSON is decoded only after the size-bounded body completes", async () => {
  let url = "";
  let options: RequestInit | undefined;
  const result = await readAllowlistedJson("https://api.coingecko.com/data", 1_000, async (input, init) => {
    url = String(input);
    options = init;
    return new Response(JSON.stringify({ value: 1 }), { status: 200 });
  });
  assert.deepEqual(result, { value: 1 });
  assert.equal(url, "https://api.coingecko.com/data");
  assert.equal(options?.redirect, "error");
  assert.ok(options?.signal instanceof AbortSignal);
});
