import type { PaywallProvider, PaymentRequired } from "@x402/express";
import { PAY_TO, SOL_PAY_TO } from "./config.js";

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeEmbeddedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/[<>&\u2028\u2029]/g, (char) => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" })[char] ?? char);
}

function formatUsdc(amount: unknown): string {
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) return "?";
  const raw = BigInt(amount);
  const whole = raw / 1_000_000n;
  const fraction = (raw % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

// The executable wallet code is built into same-origin /paywall.js. The
// payment object is inert JSON so script-src can remain free of unsafe-inline.
export const beingHumanPaywall: PaywallProvider = {
  generateHtml(paymentRequired: PaymentRequired): string {
    const accepts = (paymentRequired as any).accepts ?? [];
    const evm = accepts.find((accept: any) => accept.scheme === "exact" && String(accept.network).startsWith("eip155:")) ?? accepts[0] ?? {};
    const amount = formatUsdc(evm.amount);
    const description = String((paymentRequired as any)?.resource?.description ?? "This resource is protected by the x402 payment protocol.");
    const hasSolana = accepts.some((accept: any) => accept.scheme === "exact" && String(accept.network).startsWith("solana:"));
    const embedded = escapeEmbeddedJson({
      paymentRequired,
      expectedRecipients: { evm: PAY_TO, solana: SOL_PAY_TO },
    });
    return `<!DOCTYPE html>
<html><head><title>Payment Required — Being Human ⊙</title><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body><div style="max-width:600px;margin:50px auto;padding:20px;font-family:system-ui,sans-serif;">
<h1>Being Human ⊙</h1>
<p>${esc(description)}</p>
<p><strong>Price:</strong> $${esc(amount)} USDC on Base &nbsp;→&nbsp; <code>${esc(String(evm.payTo ?? ""))}</code></p>
${hasSolana ? "<p><strong>Solana USDC also accepted.</strong> <button id=\"paysol\" style=\"padding:10px 18px;font-size:15px;cursor:pointer;\">Pay with Solana (Phantom)</button></p>" : ""}
<button id="pay" style="padding:12px 24px;font-size:16px;cursor:pointer;">Connect &amp; pay $${esc(amount)} (Base)</button>
<br><br><label for="body" style="font-size:13px;color:#555;">Request body — only needed for POST endpoints (e.g. summarize-batch JSON). Leave empty for GET.</label><br>
<textarea id="body" rows="4" cols="60" placeholder='{"urls":["https://example.com"]}' style="font-family:monospace;font-size:12px;"></textarea>
<pre id="out" style="white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:8px;"></pre>
<script type="application/json" id="x402-payment-required">${embedded}</script>
<script src="/paywall.js" defer></script>
</div></body></html>`;
  },
};
