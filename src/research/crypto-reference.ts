import { createHash } from "node:crypto";
import { readAllowlistedJson } from "../agents/sources.js";
import { listSnapshots, putSourceSnapshot } from "../kernel/snapshots.js";

/** This adapter deliberately covers only three fixed reference assets. */
export const CRYPTO_REFERENCE_ASSETS = [
  { id: "bitcoin", symbol: "BTC" },
  { id: "ethereum", symbol: "ETH" },
  { id: "solana", symbol: "SOL" },
] as const;

export const CRYPTO_REFERENCE_URL = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin%2Cethereum%2Csolana&vs_currencies=usd&include_24hr_change=true";
export const CRYPTO_REFERENCE_SOURCE = "crypto-reference:coingecko-simple-price";
export const CRYPTO_REFERENCE_SCHEMA = "crypto-reference-v1";
export const DEFAULT_MAX_OBSERVATION_AGE_MS = 15 * 60_000;

type ObservationState = "observed" | "missing" | "invalid";
type ChangeState = "observed" | "not_provided" | "invalid";
type PriorState = "unavailable" | "available" | "stale" | "future" | "repeated";

export interface CryptoReferenceAsset {
  id: typeof CRYPTO_REFERENCE_ASSETS[number]["id"];
  symbol: typeof CRYPTO_REFERENCE_ASSETS[number]["symbol"];
  state: ObservationState;
  usd: number | null;
  change24hPct: number | null;
  change24hState: ChangeState;
  note: string;
}

export interface CryptoReferenceComparison {
  id: CryptoReferenceAsset["id"];
  symbol: CryptoReferenceAsset["symbol"];
  state: "compared" | "missing_current" | "missing_previous" | "same_observation";
  observedPriceDifferenceUsd: number | null;
  observedPriceDifferencePct: number | null;
  label: "prior-observation context only";
}

export interface CryptoReferenceBrief {
  schemaVersion: typeof CRYPTO_REFERENCE_SCHEMA;
  source: string;
  sourceUrl: string;
  retrievedAt: string;
  upstreamTimestamp: null;
  freshness: {
    state: "fresh_at_retrieval";
    ageSeconds: 0;
    maxObservationAgeSeconds: number;
    basis: "local retrieval time; CoinGecko response has no per-quote observation timestamp";
  };
  sourceSnapshotId: string;
  sourceSnapshotSha256: string;
  assets: CryptoReferenceAsset[];
  priorObservation: {
    state: PriorState;
    snapshotId: string | null;
    retrievedAt: string | null;
    ageSeconds: number | null;
    comparisons: CryptoReferenceComparison[];
    label: "prior-observation context only; not a signal, score, edge, or trade recommendation";
  };
  limitations: string[];
}

export interface CryptoReferenceDependencies {
  fetch?: typeof fetch;
  now?: () => Date;
  maxObservationAgeMs?: number;
}

interface PersistedReference {
  schemaVersion: typeof CRYPTO_REFERENCE_SCHEMA;
  sourceUrl: string;
  retrievedAt: string;
  assets: CryptoReferenceAsset[];
}

function validDate(value: Date, label: string): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error(`${label} is invalid`);
  return value;
}

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeAsset(id: CryptoReferenceAsset["id"], symbol: CryptoReferenceAsset["symbol"], value: unknown): CryptoReferenceAsset {
  if (value === undefined) {
    return { id, symbol, state: "missing", usd: null, change24hPct: null, change24hState: "not_provided", note: "No quote was returned for this fixed asset id." };
  }
  if (!isRecord(value)) {
    return { id, symbol, state: "invalid", usd: null, change24hPct: null, change24hState: "invalid", note: "The quote had an invalid shape." };
  }

  const usd = value.usd;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) {
    return { id, symbol, state: "invalid", usd: null, change24hPct: null, change24hState: "invalid", note: "The USD quote was missing or was not a finite positive number." };
  }

  const hasChange = Object.hasOwn(value, "usd_24h_change");
  const rawChange = value.usd_24h_change;
  if (!hasChange) {
    return { id, symbol, state: "observed", usd, change24hPct: null, change24hState: "not_provided", note: "USD quote observed; the source did not provide a 24-hour change." };
  }
  if (typeof rawChange !== "number" || !Number.isFinite(rawChange)) {
    return { id, symbol, state: "observed", usd, change24hPct: null, change24hState: "invalid", note: "USD quote observed; the source's 24-hour change field was invalid and is left unknown." };
  }
  return { id, symbol, state: "observed", usd, change24hPct: round(rawChange, 6), change24hState: "observed", note: "USD quote and source-reported 24-hour change observed." };
}

function parseResponse(value: unknown): CryptoReferenceAsset[] {
  if (!isRecord(value)) throw new Error("CoinGecko returned an invalid response shape");
  return CRYPTO_REFERENCE_ASSETS.map(({ id, symbol }) => normalizeAsset(id, symbol, value[id]));
}

function isPersistedAsset(value: unknown, expected: typeof CRYPTO_REFERENCE_ASSETS[number]): value is CryptoReferenceAsset {
  if (!isRecord(value) || value.id !== expected.id || value.symbol !== expected.symbol) return false;
  if (!["observed", "missing", "invalid"].includes(String(value.state))) return false;
  if (!["observed", "not_provided", "invalid"].includes(String(value.change24hState))) return false;
  if (value.usd !== null && (typeof value.usd !== "number" || !Number.isFinite(value.usd) || value.usd <= 0)) return false;
  if (value.change24hPct !== null && (typeof value.change24hPct !== "number" || !Number.isFinite(value.change24hPct))) return false;
  return typeof value.note === "string";
}

function readPrior(): Array<{ snapshotId: string; retrievedAt: string; assets: CryptoReferenceAsset[] }> {
  return listSnapshots(CRYPTO_REFERENCE_SOURCE)
    .flatMap((snapshot) => {
      const data = snapshot.data as unknown as Partial<PersistedReference>;
      const retrievedAt = typeof data.retrievedAt === "string" ? data.retrievedAt : "";
      if (data.schemaVersion !== CRYPTO_REFERENCE_SCHEMA || data.sourceUrl !== CRYPTO_REFERENCE_URL || !Number.isFinite(Date.parse(retrievedAt)) || !Array.isArray(data.assets) || data.assets.length !== CRYPTO_REFERENCE_ASSETS.length) return [];
      const assets = data.assets as unknown[];
      if (!CRYPTO_REFERENCE_ASSETS.every((expected, index) => isPersistedAsset(assets[index], expected))) return [];
      return [{ snapshotId: snapshot.id, retrievedAt, assets: assets as CryptoReferenceAsset[] }];
    })
    .sort((a, b) => Date.parse(b.retrievedAt) - Date.parse(a.retrievedAt) || a.snapshotId.localeCompare(b.snapshotId));
}

function comparePrior(
  current: CryptoReferenceAsset[],
  prior: ReturnType<typeof readPrior>[number] | undefined,
  retrievedAt: Date,
  maxAgeMs: number,
  currentPayloadHash: string,
): CryptoReferenceBrief["priorObservation"] {
  const noComparison = (): CryptoReferenceComparison[] => current.map((asset) => ({
    id: asset.id,
    symbol: asset.symbol,
    state: "missing_previous",
    observedPriceDifferenceUsd: null,
    observedPriceDifferencePct: null,
    label: "prior-observation context only",
  }));

  if (!prior) {
    return { state: "unavailable", snapshotId: null, retrievedAt: null, ageSeconds: null, comparisons: noComparison(), label: "prior-observation context only; not a signal, score, edge, or trade recommendation" };
  }

  const priorDate = new Date(prior.retrievedAt);
  const ageMs = retrievedAt.getTime() - priorDate.getTime();
  const payloadHash = createHash("sha256").update(JSON.stringify({ schemaVersion: CRYPTO_REFERENCE_SCHEMA, sourceUrl: CRYPTO_REFERENCE_URL, assets: prior.assets })).digest("hex");
  const repeated = payloadHash === currentPayloadHash;
  if (repeated) {
    return { state: "repeated", snapshotId: prior.snapshotId, retrievedAt: prior.retrievedAt, ageSeconds: ageMs < 0 ? null : Math.floor(ageMs / 1000), comparisons: current.map((asset) => ({ id: asset.id, symbol: asset.symbol, state: "same_observation", observedPriceDifferenceUsd: null, observedPriceDifferencePct: null, label: "prior-observation context only" })), label: "prior-observation context only; not a signal, score, edge, or trade recommendation" };
  }

  if (ageMs < 0) {
    return { state: "future", snapshotId: prior.snapshotId, retrievedAt: prior.retrievedAt, ageSeconds: null, comparisons: noComparison(), label: "prior-observation context only; not a signal, score, edge, or trade recommendation" };
  }
  if (ageMs > maxAgeMs) {
    return { state: "stale", snapshotId: prior.snapshotId, retrievedAt: prior.retrievedAt, ageSeconds: Math.floor(ageMs / 1000), comparisons: noComparison(), label: "prior-observation context only; not a signal, score, edge, or trade recommendation" };
  }

  const previousById = new Map(prior.assets.map((asset) => [asset.id, asset]));
  const comparisons = current.map((asset): CryptoReferenceComparison => {
    const old = previousById.get(asset.id);
    if (asset.state !== "observed" || asset.usd === null) return { id: asset.id, symbol: asset.symbol, state: "missing_current", observedPriceDifferenceUsd: null, observedPriceDifferencePct: null, label: "prior-observation context only" };
    if (!old || old.state !== "observed" || old.usd === null || old.usd <= 0) return { id: asset.id, symbol: asset.symbol, state: "missing_previous", observedPriceDifferenceUsd: null, observedPriceDifferencePct: null, label: "prior-observation context only" };
    const difference = asset.usd - old.usd;
    return {
      id: asset.id,
      symbol: asset.symbol,
      state: "compared",
      observedPriceDifferenceUsd: round(difference, 8),
      observedPriceDifferencePct: round((difference / old.usd) * 100, 6),
      label: "prior-observation context only",
    };
  });
  return { state: "available", snapshotId: prior.snapshotId, retrievedAt: prior.retrievedAt, ageSeconds: Math.floor(ageMs / 1000), comparisons, label: "prior-observation context only; not a signal, score, edge, or trade recommendation" };
}

/**
 * Fetch and store a bounded CoinGecko reference observation. This is descriptive
 * context only: it emits no signal, score, edge estimate, or trade instruction.
 */
export async function cryptoReferenceBrief(dependencies: CryptoReferenceDependencies = {}): Promise<CryptoReferenceBrief> {
  const now = dependencies.now ?? (() => new Date());
  const fetcher = dependencies.fetch ?? globalThis.fetch;
  const maxAgeMs = dependencies.maxObservationAgeMs ?? DEFAULT_MAX_OBSERVATION_AGE_MS;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1_000 || maxAgeMs > 7 * 86_400_000) throw new Error("crypto reference freshness limit is invalid");

  // Capture the pre-write history so this observation is never compared with itself.
  const history = readPrior();
  let response: unknown;
  try {
    response = await readAllowlistedJson(CRYPTO_REFERENCE_URL, 8_000, fetcher);
  } catch {
    throw new Error("CoinGecko reference observation is unavailable");
  }
  const retrievedAt = validDate(now(), "crypto reference retrieval time");
  const assets = parseResponse(response);
  const prior = history[0];
  const currentPayloadHash = createHash("sha256").update(JSON.stringify({ schemaVersion: CRYPTO_REFERENCE_SCHEMA, sourceUrl: CRYPTO_REFERENCE_URL, assets })).digest("hex");
  const priorObservation = comparePrior(assets, prior, retrievedAt, maxAgeMs, currentPayloadHash);

  const snapshotData: PersistedReference = {
    schemaVersion: CRYPTO_REFERENCE_SCHEMA,
    sourceUrl: CRYPTO_REFERENCE_URL,
    retrievedAt: retrievedAt.toISOString(),
    assets,
  };
  const stored = putSourceSnapshot(CRYPTO_REFERENCE_SOURCE, snapshotData as unknown as Record<string, unknown>, CRYPTO_REFERENCE_SCHEMA);
  return {
    schemaVersion: CRYPTO_REFERENCE_SCHEMA,
    source: "CoinGecko public simple-price endpoint",
    sourceUrl: CRYPTO_REFERENCE_URL,
    retrievedAt: retrievedAt.toISOString(),
    upstreamTimestamp: null,
    freshness: {
      state: "fresh_at_retrieval",
      ageSeconds: 0,
      maxObservationAgeSeconds: Math.floor(maxAgeMs / 1000),
      basis: "local retrieval time; CoinGecko response has no per-quote observation timestamp",
    },
    sourceSnapshotId: stored.id,
    sourceSnapshotSha256: stored.sha256,
    assets,
    priorObservation,
    limitations: [
      "The endpoint supplies no per-quote observation timestamp; freshness means retrieved now, not independently verified market-data age.",
      "CoinGecko is the sole source in this primitive; disagreement with another provider is not evaluated.",
      "Prior-observation differences are local sampling context only, not a signal, score, edge, forecast, or trade recommendation.",
      "These quotes do not establish token identity, liquidity, safety, legality, or expected performance.",
    ],
  };
}
