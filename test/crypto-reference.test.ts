import test from "node:test";
import assert from "node:assert/strict";
import { closeDatabaseForTests, getDatabase, resetDatabaseForTests } from "../src/kernel/database.js";
import { listSnapshots } from "../src/kernel/snapshots.js";
import {
  CRYPTO_REFERENCE_ASSETS,
  CRYPTO_REFERENCE_SOURCE,
  CRYPTO_REFERENCE_URL,
  DEFAULT_MAX_OBSERVATION_AGE_MS,
  cryptoReferenceBrief,
} from "../src/research/crypto-reference.js";

const BASE_TIME = new Date("2026-09-20T10:00:00.000Z");

function quotes(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bitcoin: { usd: 60_000, usd_24h_change: 1.25 },
    ethereum: { usd: 2_500, usd_24h_change: -0.5 },
    solana: { usd: 145, usd_24h_change: 3 },
    ...overrides,
  };
}

function fakeFetch(payload: unknown, inspect?: (url: URL, init?: RequestInit) => void): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    inspect?.(url, init);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

function reset() {
  resetDatabaseForTests();
}

test("fixed CoinGecko reference observation validates provenance and preserves missing 24h change as null", async () => {
  reset();
  let calls = 0;
  const brief = await cryptoReferenceBrief({
    fetch: fakeFetch(quotes({ ethereum: { usd: 2_500 } }), (url, init) => {
      calls++;
      assert.equal(url.href, CRYPTO_REFERENCE_URL);
      assert.equal(url.hostname, "api.coingecko.com");
      assert.equal(url.pathname, "/api/v3/simple/price");
      assert.equal(init?.method, undefined); // The allowlisted reader uses GET by default.
      assert.equal(init?.redirect, "error");
    }),
    now: () => new Date(BASE_TIME),
  });

  assert.equal(calls, 1);
  assert.deepEqual(brief.assets.map((asset) => [asset.id, asset.symbol]), CRYPTO_REFERENCE_ASSETS.map(({ id, symbol }) => [id, symbol]));
  assert.equal(brief.assets[0].state, "observed");
  assert.equal(brief.assets[0].change24hPct, 1.25);
  assert.equal(brief.assets[1].change24hPct, null);
  assert.equal(brief.assets[1].change24hState, "not_provided");
  assert.equal(brief.assets[1].note.includes("unknown"), false);
  assert.equal(brief.upstreamTimestamp, null);
  assert.deepEqual(brief.freshness, {
    state: "fresh_at_retrieval",
    ageSeconds: 0,
    maxObservationAgeSeconds: DEFAULT_MAX_OBSERVATION_AGE_MS / 1000,
    basis: "local retrieval time; CoinGecko response has no per-quote observation timestamp",
  });
  assert.equal(brief.priorObservation.state, "unavailable");
  assert.equal(brief.priorObservation.label.includes("not a signal, score, edge, or trade recommendation"), true);
  assert.equal(brief.sourceSnapshotSha256.length, 64);
  assert.equal(listSnapshots(CRYPTO_REFERENCE_SOURCE).length, 1);
  assert.equal(brief.sourceSnapshotId, listSnapshots(CRYPTO_REFERENCE_SOURCE)[0].id);
  assert.equal((getDatabase().prepare("SELECT COUNT(*) AS count FROM trades").get() as { count: number }).count, 0);
});

test("missing assets remain missing while malformed quote fields remain invalid instead of becoming zero", async () => {
  reset();
  const brief = await cryptoReferenceBrief({
    fetch: fakeFetch(quotes({
      bitcoin: { usd: 0, usd_24h_change: 4 },
      ethereum: undefined,
      solana: { usd: 145, usd_24h_change: "3" },
    })),
    now: () => new Date(BASE_TIME),
  });
  assert.deepEqual(brief.assets.map((asset) => asset.state), ["invalid", "missing", "observed"]);
  assert.equal(brief.assets[0].usd, null);
  assert.equal(brief.assets[0].change24hPct, null);
  assert.equal(brief.assets[1].usd, null);
  assert.equal(brief.assets[2].usd, 145);
  assert.equal(brief.assets[2].change24hPct, null);
  assert.equal(brief.assets[2].change24hState, "invalid");
});

test("malformed top-level responses and invalid freshness configuration fail closed", async () => {
  reset();
  await assert.rejects(cryptoReferenceBrief({ fetch: fakeFetch(null), now: () => new Date(BASE_TIME) }), /invalid response shape/);
  await assert.rejects(cryptoReferenceBrief({ fetch: fakeFetch([]), now: () => new Date(BASE_TIME) }), /invalid response shape/);
  await assert.rejects(cryptoReferenceBrief({ fetch: fakeFetch(quotes()), now: () => new Date(Number.NaN) }), /retrieval time is invalid/);
  await assert.rejects(cryptoReferenceBrief({ fetch: fakeFetch(quotes()), maxObservationAgeMs: 999 }), /freshness limit is invalid/);
});

test("prior sample differences are deterministic, explicitly contextual, and never produce a score or trade decision", async () => {
  reset();
  const first = await cryptoReferenceBrief({ fetch: fakeFetch(quotes()), now: () => new Date(BASE_TIME) });
  const second = await cryptoReferenceBrief({
    fetch: fakeFetch(quotes({ bitcoin: { usd: 61_200, usd_24h_change: 1.5 }, ethereum: { usd: 2_400 }, solana: { usd: 145, usd_24h_change: 3 } })),
    now: () => new Date(BASE_TIME.getTime() + 60_000),
  });
  const btc = second.priorObservation.comparisons.find((row) => row.id === "bitcoin")!;
  const eth = second.priorObservation.comparisons.find((row) => row.id === "ethereum")!;
  assert.equal(first.priorObservation.state, "unavailable");
  assert.equal(second.priorObservation.state, "available");
  assert.equal(second.priorObservation.snapshotId, first.sourceSnapshotId);
  assert.equal(btc.state, "compared");
  assert.equal(btc.observedPriceDifferenceUsd, 1_200);
  assert.equal(btc.observedPriceDifferencePct, 2);
  assert.equal(btc.label, "prior-observation context only");
  assert.equal(eth.observedPriceDifferenceUsd, -100);
  assert.equal(second.priorObservation.label.includes("not a signal, score, edge, or trade recommendation"), true);
  assert.equal("verdict" in second, false);
  assert.equal("score" in second, false);
  assert.equal("trade" in second, false);
  assert.equal((getDatabase().prepare("SELECT COUNT(*) AS count FROM trades").get() as { count: number }).count, 0);
});

test("stale and future prior observations are not used for numeric comparisons", async () => {
  reset();
  await cryptoReferenceBrief({ fetch: fakeFetch(quotes()), now: () => new Date(BASE_TIME) });
  const stale = await cryptoReferenceBrief({
    fetch: fakeFetch(quotes({ bitcoin: { usd: 65_000, usd_24h_change: 4 } })),
    now: () => new Date(BASE_TIME.getTime() + DEFAULT_MAX_OBSERVATION_AGE_MS + 1),
  });
  assert.equal(stale.priorObservation.state, "stale");
  assert.ok(stale.priorObservation.comparisons.every((row) => row.observedPriceDifferenceUsd === null));

  reset();
  await cryptoReferenceBrief({ fetch: fakeFetch(quotes()), now: () => new Date(BASE_TIME.getTime() + 60_000) });
  const future = await cryptoReferenceBrief({
    fetch: fakeFetch(quotes({ bitcoin: { usd: 61_000, usd_24h_change: 2 } })),
    now: () => new Date(BASE_TIME),
  });
  assert.equal(future.priorObservation.state, "future");
  assert.equal(future.priorObservation.ageSeconds, null);
  assert.ok(future.priorObservation.comparisons.every((row) => row.observedPriceDifferencePct === null));
});

test("repeated identical input is content-addressed and not presented as movement", async () => {
  reset();
  const deps = { fetch: fakeFetch(quotes()), now: () => new Date(BASE_TIME) };
  const first = await cryptoReferenceBrief(deps);
  const repeat = await cryptoReferenceBrief(deps);
  assert.equal(repeat.sourceSnapshotId, first.sourceSnapshotId);
  assert.equal(repeat.sourceSnapshotSha256, first.sourceSnapshotSha256);
  assert.equal(repeat.priorObservation.state, "repeated");
  assert.ok(repeat.priorObservation.comparisons.every((row) => row.state === "same_observation" && row.observedPriceDifferenceUsd === null));
  assert.equal(listSnapshots(CRYPTO_REFERENCE_SOURCE).length, 1);
});

test("single-source scope is explicit: no cross-provider disagreement is inferred", async () => {
  reset();
  const brief = await cryptoReferenceBrief({ fetch: fakeFetch(quotes()), now: () => new Date(BASE_TIME) });
  assert.ok(brief.limitations.some((item) => item.includes("sole source")));
  assert.ok(brief.limitations.some((item) => item.includes("disagreement with another provider is not evaluated")));
});

test.after(() => closeDatabaseForTests());
