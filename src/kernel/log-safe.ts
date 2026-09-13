/**
 * Keep diagnostics useful without allowing credential-shaped values to cross
 * the process boundary. This is intentionally duplicated from the buyer
 * scripts so application code never imports a runnable script helper.
 */
export function safeErrorMessage(error: unknown): string {
  return String(error instanceof Error ? error.message : error)
    .replace(/(bearer\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/(EVM_PRIVATE_KEY|SOL_PAYER_KEY|CDP_API_KEY_ID|CDP_API_KEY_SECRET|CDP_WALLET_SECRET|GITHUB_TOKEN|MODEL_API_KEY)\s*[:=]?\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .replace(/0x[0-9a-fA-F]{64}/g, "0x[REDACTED]")
    .replace(/\b[1-9A-HJ-NP-Za-km-z]{64,}\b/g, "[REDACTED]")
    .slice(0, 400);
}
