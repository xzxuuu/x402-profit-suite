import { config as loadDotenv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ENV_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env");
const PUBLIC_ENV_NAMES = new Set(["X402_PAY_TO", "SOL_PAY_TO"]);
let publicFileValues: Record<string, string> | undefined;

function stripEnvValue(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Read only non-secret recipient settings from the local .env file.
 * Secret-bearing lines are deliberately ignored instead of being parsed into
 * a process-wide object during a dry run.
 */
function readPublicFileValues(): Record<string, string> {
  if (publicFileValues) return publicFileValues;
  const values: Record<string, string> = {};
  try {
    if (!existsSync(ENV_PATH)) return (publicFileValues = values);
    for (const line of readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match || !PUBLIC_ENV_NAMES.has(match[1])) continue;
      values[match[1]] = stripEnvValue(match[2]);
    }
  } catch {
    // Missing/unreadable local configuration is handled as missing below.
  }
  return (publicFileValues = values);
}

export function publicEnv(name: "X402_PAY_TO" | "SOL_PAY_TO"): string {
  const processValue = process.env[name]?.trim();
  if (processValue) return processValue;
  // Tests must be hermetic: an unset synthetic recipient must not fall back to
  // a developer's real checkout .env. Production and local CLI runs may read
  // only the allowlisted public recipient lines below.
  if (process.env.NODE_ENV === "test") return "";
  return readPublicFileValues()[name] || "";
}

/** Load the full .env only after the caller has explicitly opted into spend mode. */
export function loadSecretEnvForSpend(): void {
  loadDotenv({ path: ENV_PATH, override: false });
}

export function secretEnv(name: "EVM_PRIVATE_KEY" | "SOL_PAYER_KEY"): string {
  return process.env[name]?.trim() ?? "";
}
