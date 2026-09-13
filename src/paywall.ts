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
    const embedded = escapeEmbeddedJson({
      paymentRequired,
      expectedRecipients: { evm: PAY_TO, solana: SOL_PAY_TO },
    });
    return `<!DOCTYPE html>
<html lang="en"><head><title>Payment Required — Being Human ⊙</title><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
:root{--bg:#0b0b10;--card:#15151d;--line:#2a2a38;--txt:#f2f2f5;--mut:#a5a5b8;--acc:#7c6cff;--acc2:#9a8fff;--grn:#3ddc84;--warn:#ffd166}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(900px 460px at 50% -12%,#20203a,var(--bg));color:var(--txt);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.55}
.wrap{width:min(720px,calc(100% - 32px));margin:0 auto;padding:38px 0 64px}.brand{display:flex;align-items:center;gap:10px;color:var(--mut);font-size:14px;letter-spacing:.02em}.glyph{display:grid;place-items:center;width:32px;height:32px;border:1px solid var(--line);border-radius:50%;color:var(--acc2);font-size:22px}.hero{padding:38px 0 20px}.eyebrow{color:var(--acc2);font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}.hero h1{font-size:clamp(30px,6vw,46px);line-height:1.08;margin:10px 0 12px}.hero p{max-width:600px;margin:0;color:var(--mut);font-size:17px}.panel{background:rgba(21,21,29,.94);border:1px solid var(--line);border-radius:18px;padding:24px;box-shadow:0 18px 60px rgba(0,0,0,.24)}.payment{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;padding-bottom:20px;border-bottom:1px solid var(--line)}.label{display:block;color:var(--mut);font-size:13px;margin-bottom:4px}.amount{font-size:30px;font-weight:800;letter-spacing:-.02em}.network{color:var(--grn);font-weight:700;white-space:nowrap}.recipient{margin:18px 0 0;color:var(--mut);font-size:13px;overflow-wrap:anywhere}.recipient code{color:var(--txt);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}.actions{display:grid;gap:12px;margin-top:22px}.btn{width:100%;border:0;border-radius:11px;padding:13px 18px;background:linear-gradient(135deg,var(--acc),#6254dc);color:#fff;font:inherit;font-weight:750;cursor:pointer;box-shadow:0 8px 24px rgba(124,108,255,.24)}.btn:hover{background:linear-gradient(135deg,var(--acc2),var(--acc))}.hint{color:var(--mut);font-size:13px;margin:0}.advanced{margin-top:20px}.advanced summary{color:var(--mut);cursor:pointer;font-size:13px}.advanced label{display:block;color:var(--mut);font-size:13px;margin:14px 0 7px}.advanced textarea{width:100%;min-height:100px;resize:vertical;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:#0f0f16;color:var(--txt);font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}.advanced textarea:focus{outline:2px solid var(--acc);outline-offset:1px}.result{min-height:48px;margin:18px 0 0;padding:12px;border:1px solid var(--line);border-radius:10px;background:#0f0f16;color:var(--mut);white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}.foot{margin:18px 0 0;color:var(--mut);font-size:12px;text-align:center}@media(max-width:520px){.wrap{width:min(100% - 22px,720px);padding-top:24px}.panel{padding:18px}.payment{display:block}.network{display:inline-block;margin-top:8px}.hero{padding-top:30px}}
</style></head>
<body><main class="wrap">
<div class="brand"><span class="glyph">⊙</span><span>Being Human</span></div>
<section class="hero"><div class="eyebrow">x402 access</div><h1>One small payment.<br>Useful JSON.</h1><p>${esc(description)}</p></section>
<section class="panel" aria-labelledby="payment-title"><div class="payment"><div><span class="label" id="payment-title">Payment required</span><div class="amount">$${esc(amount)} USDC</div></div><div class="network">Base</div></div>
<p class="recipient"><span class="label">Settles to</span><code>${esc(String(evm.payTo ?? ""))}</code></p>
<div class="actions"><button id="pay" class="btn" type="button">Connect &amp; pay $${esc(amount)} (Base)</button><p class="hint">Your wallet will show the final USDC authorization before anything is signed.</p></div>
<details class="advanced"><summary>Advanced request options</summary><label for="body">Request body — only needed for POST endpoints. Leave empty for GET.</label><textarea id="body" rows="4" placeholder='{"urls":["https://example.com"]}'></textarea></details>
<pre id="out" class="result" aria-live="polite"></pre></section>
<p class="foot">No account. No subscription. Payment is handled by your wallet through x402.</p>
<script type="application/json" id="x402-payment-required">${embedded}</script>
<script src="/paywall.js" defer></script>
</main></body></html>`;
  },
};
