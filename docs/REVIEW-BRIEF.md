# Codex security review — brief (2026-09-12)

Repo: private. Stack: Express 4 + TS, x402 v2 (CDP facilitator), Railway + volume.
Live: https://api.bh.dev (production, Base + Solana). Money moved: $0.09 USDC in,
$0 out. Equity $100.01.

## What to review (priority order)
1. **`src/paywall.ts` (inline browser JS, ~130 lines)** — hand-built EIP-3009
   payment flow + Solana SPL-transfer flow. Browser vendors CDN libs
   (viem, @solana/web3.js via jsdelivr). Look for: envelope-shape drift vs
   `@x402/evm` + `@x402/svm` client code in node_modules, XSS in interpolated
   values (`esc()` + `\u003c` JSON escaping claimed — verify), insecure CDN
   patterns (no SRI/subresource integrity — known gap, flag if you want it).
2. **Key handling** — `.env` gitignored, secrets only via env; `scripts/pay-official.ts`
   and `scripts/diag-facilitator.ts` run locally. Confirm no secret reaches logs:
   paylog logger was REMOVED (commit "Remove temp paylog"); verify no residue.
3. **SSRF surface** — `src/services/summarize.ts` fetches user URLs post-payment.
   Guard: DNS-resolve + private-range block per hop, 3 manual redirects, 2MB cap,
   8s timeout. Probe: DNS rebinding (resolve vs fetch TOCTOU — known residual risk),
   redirect-to-metadata, oversized/slowloris.
4. **Trust boundaries** — CDP facilitator (verify/settle), public RPCs
   (mainnet.base.org, api.mainnet-beta.solana.com), CoinGecko/DEX Screener/GitHub
   (read-only data), jsdelivr CDN (page integrity). No custodied keys server-side.
5. **Ledger integrity** — file JSON at `data/` (Railway volume + repo seed).
   `recordEarn`/`recordSpend` are the only writers; all file I/O inside them is
   synchronous, so each mutation is atomic on Node's single thread (no interleave
   window). Confirm no async gaps were introduced between load and save.
6. **Rate limiting** — in-memory Map, 180/min global + 60/min /api. Check bypasses
   (XFF spoofing under `trust proxy 1`, Map exhaustion guard).

## Accepted risks

- qs advisories remain via Express 4; request sizes and the bounded rate limiter reduce practical exposure. Express 5 migration remains queued.
- CORS is open because the API is intentionally public and does not use cookie-based authentication.
- RHC remains a read-only testnet scaffold; no mainnet money path exists.
- DNS resolve/fetch TOCTOU remains a residual SSRF risk. Literal IPv4/IPv6 ambiguity, private-range, redirect, and batch-deadline protections are enforced separately.
- `trust proxy` is intentionally scoped to Railway-only ingress. Direct origin access is blocked, Railway supplies the trusted proxy hop, and spoofed inbound XFF values are not used as the effective client IP. Any ingress change must preserve this invariant.
- The browser wallet dependencies are temporarily loaded from pinned jsdelivr URLs under the application CSP. This remains a supply-chain integrity residual until the audited bundles are vendored; CSP restricts execution/connectivity policy but does not provide SRI-equivalent byte integrity.
- Solana browser E2E testing is pending seller USDC associated-token-account provisioning. The browser now performs a loud precheck and does not silently add a user-funded ATA-create instruction or sign an incompatible transaction.

## Operational caveat (not an accepted risk — action stays open)
If historical access to the credential-bearing local `.env` cannot be ruled out, rotate the CDP API key and GitHub token. File mode 0600 protects the current checkout but does not revoke previously copied credentials.

## Out of scope
Profitability opinions, tokenomics, freelance/bounty ops docs.

## How to report
File-by-file findings with severity + exploit sketch + minimal fix. No refactors.
