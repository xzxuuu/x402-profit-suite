import { registerArtifactFile } from "./artifacts.js";
import type { Artifact, UnitId } from "./types.js";

export type DeliveryFormat = "json" | "markdown" | "csv" | "report-bundle";
export type Freshness = "fresh" | "stale" | "unknown";

const DELIVERY_FORMATS = new Set<DeliveryFormat>(["json", "markdown", "csv", "report-bundle"]);
const FRESHNESS_VALUES = new Set<Freshness>(["fresh", "stale", "unknown"]);

export interface ProductProvenance {
  productId: string;
  schemaVersion: string;
  sources: string[];
  retrievedAt: string;
  freshness: Freshness;
  disclaimer: string;
  deterministicFixture: string;
  deliveryFormat: DeliveryFormat;
  metadata?: Record<string, unknown>;
}

function boundedText(name: string, value: string, max: number): string {
  if (!value || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`${name} is invalid`);
  return value;
}

function assertJsonMetadata(value: unknown, depth = 0, seen = new WeakSet<object>()): void {
  if (depth > 8) throw new Error("product metadata is too deeply nested");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("product metadata contains a non-finite number");
    return;
  }
  if (!value || typeof value !== "object") throw new Error("product metadata must be JSON-compatible");
  if (seen.has(value)) throw new Error("product metadata contains a circular value");
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertJsonMetadata(item, depth + 1, seen);
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error("product metadata must contain plain objects");
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      boundedText("product metadata key", key, 160);
      assertJsonMetadata(item, depth + 1, seen);
    }
  }
  seen.delete(value);
}

export function validateProductProvenance(input: ProductProvenance): void {
  boundedText("product id", input.productId, 120);
  if (!/^[A-Za-z0-9:_-]+$/.test(input.productId)) throw new Error("product id is invalid");
  boundedText("schema version", input.schemaVersion, 80);
  if (!/^[A-Za-z0-9._-]+$/.test(input.schemaVersion)) throw new Error("product schema version is invalid");
  if (!Array.isArray(input.sources) || input.sources.length < 1 || input.sources.length > 50 || input.sources.some((source) => typeof source !== "string" || !source || source.length > 240 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(source))) throw new Error("product sources are invalid");
  if (typeof input.retrievedAt !== "string" || !Number.isFinite(Date.parse(input.retrievedAt))) throw new Error("product retrievedAt is invalid");
  if (!FRESHNESS_VALUES.has(input.freshness)) throw new Error("product freshness is invalid");
  boundedText("product disclaimer", input.disclaimer, 2_000);
  boundedText("product fixture", input.deterministicFixture, 240);
  if (!/^[A-Za-z0-9_./:-]+$/.test(input.deterministicFixture)) throw new Error("product fixture is invalid");
  if (!DELIVERY_FORMATS.has(input.deliveryFormat)) throw new Error("product delivery format is invalid");
  if (input.metadata !== undefined) {
    if (!input.metadata || typeof input.metadata !== "object" || Array.isArray(input.metadata)) throw new Error("product metadata is invalid");
    assertJsonMetadata(input.metadata);
    const serialized = JSON.stringify(input.metadata);
    if (Buffer.byteLength(serialized, "utf8") > 16 * 1024) throw new Error("product metadata is too large");
  }
}

/** Register a reviewed file with mandatory, typed provenance metadata. */
export function registerDataProductFile(unitId: Extract<UnitId, "data" | "treasury">, kind: string, filename: string, provenance: ProductProvenance): Artifact {
  validateProductProvenance(provenance);
  return registerArtifactFile(unitId, kind, filename, provenance.schemaVersion, {
    ...(provenance.metadata ?? {}),
    productId: provenance.productId,
    schemaVersion: provenance.schemaVersion,
    sources: [...provenance.sources],
    retrievedAt: new Date(Date.parse(provenance.retrievedAt)).toISOString(),
    freshness: provenance.freshness,
    disclaimer: provenance.disclaimer,
    deterministicFixture: provenance.deterministicFixture,
    deliveryFormat: provenance.deliveryFormat,
  });
}
