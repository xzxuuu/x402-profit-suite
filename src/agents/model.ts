import { createHash, randomUUID } from "node:crypto";
import { getDatabase, withWriteTransaction } from "../kernel/database.js";
import { safeErrorMessage } from "../kernel/log-safe.js";

export type ModelProviderName = "mock" | "daybreak-blue" | "claude" | "gemini" | "grok" | "chinese";

export interface ModelRequest {
  task: string;
  input: Record<string, unknown>;
  constraints: string[];
  maxOutputBytes?: number;
}

export interface ModelResponse {
  provider: ModelProviderName;
  model: string;
  runId: string;
  output: Record<string, unknown>;
}

export interface ModelProvider {
  readonly name: ModelProviderName;
  readonly model: string;
  complete(request: ModelRequest): Promise<Record<string, unknown>>;
}

const SECRET_PATTERN = /(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:EVM_PRIVATE_KEY|SOL_PAYER_KEY|CDP_API_KEY_(?:ID|SECRET)|CDP_WALLET_SECRET|GITHUB_TOKEN|MODEL_API_KEY)\s*[=:]|"(?:EVM_PRIVATE_KEY|SOL_PAYER_KEY|CDP_API_KEY_(?:ID|SECRET)|CDP_WALLET_SECRET|GITHUB_TOKEN|MODEL_API_KEY)"\s*:\s*"|Bearer\s+[A-Za-z0-9._~+/=-]{12,})/i;

function inputHash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function assertModelInput(request: ModelRequest): void {
  if (!request.task || !/^[a-z][a-z0-9_-]{1,63}$/.test(request.task)) throw new Error("model task is invalid");
  const serialized = JSON.stringify(request.input);
  if (Buffer.byteLength(serialized, "utf8") > 64 * 1024) throw new Error("model input is too large");
  if (!Array.isArray(request.constraints) || request.constraints.length > 32 || request.constraints.some((value) => typeof value !== "string" || value.length > 500)) throw new Error("model constraints are invalid");
  const serializedConstraints = JSON.stringify(request.constraints);
  if (SECRET_PATTERN.test(serialized) || SECRET_PATTERN.test(serializedConstraints)) throw new Error("secret-like content is not allowed in model input");
  if (request.maxOutputBytes !== undefined && (!Number.isSafeInteger(request.maxOutputBytes) || request.maxOutputBytes < 1 || request.maxOutputBytes > 128 * 1024)) throw new Error("model output limit is invalid");
}

function assertModelOutput(output: unknown): asserts output is Record<string, unknown> {
  if (!output || typeof output !== "object" || Array.isArray(output)) throw new Error("model output must be an object");
  const value = output as Record<string, unknown>;
  if (value.decision !== undefined && (typeof value.decision !== "string" || !["observe", "propose", "skip"].includes(value.decision))) throw new Error("model decision is invalid");
  if (value.confidence !== undefined && (typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1)) throw new Error("model confidence is invalid");
  if (value.rationale !== undefined && (typeof value.rationale !== "string" || value.rationale.length > 4_000)) throw new Error("model rationale is invalid");
}

class MockProvider implements ModelProvider {
  readonly name = "mock" as const;
  readonly model = "deterministic-mock-v1";
  async complete(request: ModelRequest): Promise<Record<string, unknown>> {
    return {
      decision: "observe",
      confidence: 0,
      rationale: `deterministic mock assessment for ${request.task}`,
      constraintsApplied: request.constraints,
    };
  }
}

class UnconfiguredProvider implements ModelProvider {
  readonly model: string;
  constructor(public readonly name: Exclude<ModelProviderName, "mock">) {
    this.model = process.env.MODEL_NAME?.trim() || `${name}-unconfigured`;
  }
  async complete(): Promise<Record<string, unknown>> {
    throw new Error(`model provider ${this.name} is not configured; set its secret through the host secret manager before enabling it`);
  }
}

export function modelProvider(name = process.env.MODEL_PROVIDER ?? "mock"): ModelProvider {
  const allowed: ModelProviderName[] = ["mock", "daybreak-blue", "claude", "gemini", "grok", "chinese"];
  if (!allowed.includes(name as ModelProviderName)) throw new Error(`unsupported model provider ${JSON.stringify(name)}`);
  return name === "mock" ? new MockProvider() : new UnconfiguredProvider(name as Exclude<ModelProviderName, "mock">);
}

export async function runModel(request: ModelRequest, provider = modelProvider()): Promise<ModelResponse> {
  assertModelInput(request);
  const runId = `model-${randomUUID()}`;
  const startedAt = new Date().toISOString();
  const hash = inputHash(request.input);
  withWriteTransaction((db) => db.prepare("INSERT INTO model_runs(id, provider, model, task, input_sha256, status, started_at, metadata_json) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)").run(runId, provider.name, provider.model, request.task, hash, startedAt, JSON.stringify({ constraints: request.constraints, maxOutputBytes: request.maxOutputBytes ?? 16_384 })));
  try {
    const output = await provider.complete(request);
    assertModelOutput(output);
    const outputJson = JSON.stringify(output);
    const maxOutput = request.maxOutputBytes ?? 16_384;
    if (Buffer.byteLength(outputJson, "utf8") > maxOutput) throw new Error("model output is too large");
    if (SECRET_PATTERN.test(outputJson)) throw new Error("model output contained secret-like content");
    withWriteTransaction((db) => db.prepare("UPDATE model_runs SET status='completed', output_sha256=?, completed_at=?, metadata_json=? WHERE id=?").run(createHash("sha256").update(outputJson).digest("hex"), new Date().toISOString(), JSON.stringify({ constraints: request.constraints, outputBytes: Buffer.byteLength(outputJson, "utf8") }), runId));
    return { provider: provider.name, model: provider.model, runId, output };
  } catch (error) {
    const message = safeErrorMessage(error);
    withWriteTransaction((db) => db.prepare("UPDATE model_runs SET status='failed', completed_at=?, metadata_json=? WHERE id=?").run(new Date().toISOString(), JSON.stringify({ error: message }), runId));
    throw new Error(message);
  }
}
