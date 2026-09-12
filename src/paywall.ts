import type { PaywallProvider, PaymentRequired } from "@x402/express";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Functional EIP-1193 paywall: connect wallet → sign EIP-3009 authorization →
// retry with PAYMENT-SIGNATURE. Works with MetaMask/Coinbase Wallet on Base.
export const beingHumanPaywall: PaywallProvider = {
  generateHtml(paymentRequired: PaymentRequired, _config?: unknown): string {
    const accepts = (paymentRequired as any).accepts ?? [];
    const opt = accepts.find((a: any) => a.scheme === "exact" && String(a.network).startsWith("eip155:")) ?? accepts[0] ?? {};
    const amount = opt.amount ?? "?";
    const decimals = 6;
    const human = (() => {
      try {
        return (BigInt(amount) / 10n ** BigInt(decimals)).toString() + "." + (BigInt(amount) % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").replace(/0+$/, "") || "0";
      } catch {
        return String(amount);
      }
    })();
    const embedded = JSON.stringify(paymentRequired).replace(/</g, "\\u003c");
    return `<!DOCTYPE html>
<html><head><title>Payment Required — Being Human ⊙</title><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body><div style="max-width:600px;margin:50px auto;padding:20px;font-family:system-ui,sans-serif;">
<h1>Being Human ⊙</h1>
<p>${esc((paymentRequired as any)?.resource?.description ?? "This resource is protected by the x402 payment protocol.")}</p>
<p><strong>Price:</strong> $${esc(human)} USDC on Base &nbsp;→&nbsp; <code>${esc(opt.payTo ?? "")}</code></p>
${((paymentRequired as any).accepts || []).some((a: any) => String(a.network || "").startsWith("solana:")) ? "<p><strong>Solana USDC also accepted</strong> — pay with any Solana wallet via an x402 client app. One-click Solana checkout in the browser ships next.</p>" : ""}
<button id="pay" style="padding:12px 24px;font-size:16px;cursor:pointer;">Connect &amp; pay $${esc(human)}</button>
<pre id="out" style="white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:8px;"></pre>
<script type="importmap">{"imports":{"viem":"https://cdn.jsdelivr.net/npm/viem@2.56.3/+esm","viem/chains":"https://cdn.jsdelivr.net/npm/viem@2.56.3/chains/+esm"}}</script>
<script type="module">
import { createWalletClient, custom } from "viem";
import { base } from "viem/chains";
const PR = ${embedded};
const out = (t) => { document.getElementById('out').textContent = t; };
document.getElementById('pay').onclick = async () => {
  try {
    if (!window.ethereum) { out('No browser wallet found. Install MetaMask or Coinbase Wallet.'); return; }
    const req = (PR.accepts || []).find(a => a.scheme === 'exact' && String(a.network).startsWith('eip155:')) || PR.accepts[0];
    if (!req) { out('No payable option.'); return; }
    const chainId = parseInt(String(req.network).split(':')[1], 10);
    out('Connecting wallet…');
    const wallet = createWalletClient({ chain: chainId === 8453 ? base : undefined, transport: custom(window.ethereum) });
    await window.ethereum.request({ method: 'eth_requestAccounts' });
    const [from] = await wallet.getAddresses();
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + chainId.toString(16) }] }).catch(() => {});
    const now = Math.floor(Date.now() / 1000);
    const nonce = '0x' + [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2,'0')).join('');
    // Exact same construction as the official @x402/evm client (BigInt values, viem signing)
    const authorization = { from, to: req.payTo, value: req.amount, validAfter: '0', validBefore: String(now + (req.maxTimeoutSeconds || 300)), nonce };
    out('Sign the USDC authorization in your wallet…');
    const signature = await wallet.signTypedData({
      account: from,
      domain: { name: req.extra.name, version: req.extra.version, chainId, verifyingContract: req.asset },
      types: { TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' } ] },
      primaryType: 'TransferWithAuthorization',
      message: { from, to: req.payTo, value: BigInt(req.amount), validAfter: BigInt(0), validBefore: BigInt(now + (req.maxTimeoutSeconds || 300)), nonce }
    });
    // v2 envelope shape (matches @x402/core client): server reads requirements from accepted
    const envelope = { x402Version: PR.x402Version, payload: { signature, authorization }, extensions: PR.extensions || {}, resource: PR.resource, accepted: req };
    out('Settling…');
    const r = await fetch(location.href, { headers: { 'Accept': 'application/json', 'PAYMENT-SIGNATURE': btoa(JSON.stringify(envelope)) } });
    const body = await r.text();
    out('HTTP ' + r.status + ' ' + body.slice(0, 2000));
  } catch (e) { out('Failed: ' + (e && e.message ? e.message : e)); }
};
</script></div></body></html>`;
  },
};
