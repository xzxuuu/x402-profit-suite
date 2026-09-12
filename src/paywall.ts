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
${((paymentRequired as any).accepts || []).some((a: any) => String(a.network || "").startsWith("solana:")) ? "<p><strong>Solana USDC also accepted.</strong> <button id=\"paysol\" style=\"padding:10px 18px;font-size:15px;cursor:pointer;\">Pay with Solana (Phantom)</button></p>" : ""}
<button id="pay" style="padding:12px 24px;font-size:16px;cursor:pointer;">Connect &amp; pay $${esc(human)} (Base)</button>
<br><br><label for="body" style="font-size:13px;color:#555;">Request body — only needed for POST endpoints (e.g. summarize-batch JSON). Leave empty for GET.</label><br>
<textarea id="body" rows="4" cols="60" placeholder='{"urls":["https://example.com"]}' style="font-family:monospace;font-size:12px;"></textarea>
<pre id="out" style="white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:8px;"></pre>
<script type="importmap">{"imports":{"viem":"https://cdn.jsdelivr.net/npm/viem@2.56.3/+esm","viem/chains":"https://cdn.jsdelivr.net/npm/viem@2.56.3/chains/+esm"}}</script>
<script type="module">
import { createWalletClient, custom } from "viem";
import { base } from "viem/chains";
const PR = ${embedded};
const out = (t) => { document.getElementById('out').textContent = t; };
// UTF-8-safe base64 (btoa alone throws on non-Latin1) — mirrors official core encoder
const b64utf = (s) => { const b = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(bin); };
// Retry preserving method + body: POST body comes from the textarea above (Codex #4)
const retryOpts = (sig) => {
  const raw = (document.getElementById('body').value || '').trim();
  if (raw) return { method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'PAYMENT-SIGNATURE': sig }, body: raw };
  return { headers: { 'Accept': 'application/json', 'PAYMENT-SIGNATURE': sig } };
};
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
    const r = await fetch(location.href, retryOpts(b64utf(JSON.stringify(envelope))));
    const body = await r.text();
    out('HTTP ' + r.status + ' ' + body.slice(0, 2000));
  } catch (e) { out('Failed: ' + (e && e.message ? e.message : e)); }
};
const solBtn = document.getElementById('paysol');
if (solBtn) solBtn.onclick = async () => {
  try {
    const provider = window.solana;
    if (!provider || !provider.isPhantom) { out('Install Phantom to pay on Solana.'); return; }
    const req = (PR.accepts || []).find(a => a.scheme === 'exact' && String(a.network).startsWith('solana:'));
    if (!req) { out('No Solana option.'); return; }
    out('Loading Solana libraries…');
    const [web3, spl] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/@solana/web3.js@1.98.0/+esm'),
      import('https://cdn.jsdelivr.net/npm/@solana/spl-token@0.4.8/+esm')
    ]);
    out('Connecting Phantom…');
    await provider.connect();
    const payer = provider.publicKey;
    const isDev = String(req.network).includes('Devnet') || String(req.network).includes('devnet') || String(req.network).endsWith('EtWTRABZaYq6iMfeYKouRu166VU2xqa1');
    const rpcUrl = isDev ? 'https://api.devnet.solana.com' : 'https://api.mainnet-beta.solana.com';
    const conn = new web3.Connection(rpcUrl, 'confirmed');
    const mint = new web3.PublicKey(req.asset);
    const dest = new web3.PublicKey(req.payTo);
    // Mint decimals from chain (never hardcoded): supports SPL Token + Token-2022 assets
    const mintInfo = await conn.getParsedAccountInfo(mint);
    const decimals = mintInfo?.value?.data?.parsed?.info?.decimals;
    if (typeof decimals !== 'number') { out('Cannot read token mint decimals — aborting.'); return; }
    const srcAtaAddr = await spl.getAssociatedTokenAddress(mint, payer).then(a => Array.isArray(a) ? a[0] : a);
    const dstAtaAddr = await spl.getAssociatedTokenAddress(mint, dest).then(a => Array.isArray(a) ? a[0] : a);
    const ixs = [];
    ixs.push(web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 20000 }));
    ixs.push(web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }));
    // Seller ATA must exist: silently adding a payer-funded create would change
    // the official tx layout (verifier expects transfer at index 2) and charge
    // rent outside the displayed price. Fail loudly instead.
    const dstInfo = await conn.getAccountInfo(dstAtaAddr);
    if (!dstInfo) { out('Seller USDC account not provisioned on ' + (isDev ? 'devnet' : 'mainnet') + ' — operator must create it before Solana sales. EVM checkout works now.'); return; }
    ixs.push(spl.createTransferCheckedInstruction(srcAtaAddr, mint, dstAtaAddr, payer, BigInt(req.amount), decimals));
    const memoBytes = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2,'0')).join('');
    ixs.push(new web3.TransactionInstruction({ keys: [], programId: new web3.PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), data: new TextEncoder().encode(memoBytes) }));
    const { blockhash } = await conn.getLatestBlockhash();
    const msg = new web3.TransactionMessage({ payerKey: new web3.PublicKey(req.extra.feePayer), recentBlockhash: blockhash.blockhash, instructions: ixs }).compileToV0Message();
    const tx = new web3.VersionedTransaction(msg);
    out('Sign the USDC transfer in Phantom… (facilitator pays gas)');
    const signed = await provider.signTransaction(tx);
    const bytes = signed.serialize();
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    const wire = btoa(bin);
    const envelope = { x402Version: PR.x402Version, payload: { transaction: wire }, extensions: PR.extensions || {}, resource: PR.resource, accepted: req };
    out('Settling…');
    const r = await fetch(location.href, retryOpts(b64utf(JSON.stringify(envelope))));
    out('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 2000));
  } catch (e) { out('Solana pay failed: ' + (e && e.message ? e.message : e)); }
};
</script></div></body></html>`;
  },
};
