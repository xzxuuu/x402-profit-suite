import type { RiskClass } from "./types.js";

export interface ConnectorManifest {
  id: string;
  destinationType: "local-artifact" | "social" | "bounty-submission";
  destinations: string[];
  capability: "read" | "write";
  approvalClass: RiskClass;
  credentialName?: string;
  idempotency: "required" | "none";
  timeoutMs: number;
  retries: number;
  publicReceipt: string;
  redaction: string;
}

export const CONNECTOR_MANIFESTS: readonly ConnectorManifest[] = [
  { id: "local-artifact", destinationType: "local-artifact", destinations: ["workspace-artifacts"], capability: "write", approvalClass: "local_artifact", idempotency: "required", timeoutMs: 10_000, retries: 0, publicReceipt: "artifact id + sha256", redaction: "no credentials or prompt text" },
];

export function connector(id: string): ConnectorManifest {
  const found = CONNECTOR_MANIFESTS.find((value) => value.id === id);
  if (!found) throw new Error(`connector is not configured: ${id}`);
  return found;
}

export function assertConnectorUse(manifest: ConnectorManifest, destination: string, riskClass: RiskClass, approved: boolean, idempotencyKey?: string): void {
  if (!manifest.destinations.includes(destination)) throw new Error("connector destination is not allowlisted");
  if (manifest.capability === "write" && !approved) throw new Error("connector write requires matching owner approval");
  if (manifest.approvalClass !== riskClass) throw new Error("connector approval class mismatch");
  if (manifest.idempotency === "required" && !idempotencyKey) throw new Error("connector idempotency key is required");
  if (idempotencyKey && !/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) throw new Error("connector idempotency key is invalid");
}

export function unavailableExternalConnector(destinationType: ConnectorManifest["destinationType"]): never {
  throw new Error(`no external ${destinationType} connector is configured; no network write was attempted`);
}
