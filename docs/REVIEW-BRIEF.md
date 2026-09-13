# Codex security review — closure brief (2026-09-13)

Repo: private. Stack: Express 4 + TS, x402 v2 (CDP facilitator), Railway + volume.
Live: https://api.bh.dev (production, Base + Solana). Money moved: $0.09 USDC in,
$0 out. Equity $100.01.

## Closure state

Round two #17 (stale derived ledger units) and the round-three seed/empty-volume
extension are closed: every load path reconciles units in memory and atomically
persists the corrected state before returning it. The guarded buyer now defaults
to dry run, requires explicit `--spend`, requires `--confirm-mainnet` for
mainnet, enforces a fixed 100,000-atomic-unit ($0.10) ceiling, and uses the
official `@x402/fetch`, `@x402/core`, `@x402/evm`, and `@x402/svm` construction.
The browser wallet implementation is locally bundled with a generated version
and SHA-256 manifest; the jsdelivr executable-script residual is removed.

## What remains in scope for regression review

1. **Buyer and browser payment boundary** — `scripts/lib/` and `src/client/`
   enforce exact x402 v2, official USDC, exact selected network, configured
   recipient, same-origin resource, safe target URL, refusal of redirects,
   fixed amount cap, and Solana seller-ATA preflight. `src/paywall.ts` carries
   only escaped inert JSON and a same-origin script reference.
2. **Key handling** — `.env` is gitignored and ignored by Docker builds; buyer
   dry runs do not load secret env values. `scripts/pay-official.ts`,
   `scripts/pay-solana.ts`, and `scripts/diag-facilitator.ts` are log-safe.
3. **SSRF surface** — `src/services/summarize.ts` fetches user URLs post-payment.
   Guard: DNS-resolve + private-range block per hop, 3 manual redirects, 2MB cap,
   8s timeout. Probe: DNS rebinding (resolve vs fetch TOCTOU — known residual risk),
   redirect-to-metadata, oversized/slowloris.
4. **Trust boundaries** — CDP facilitator (verify/settle), public RPCs
   (mainnet.base.org, api.mainnet-beta.solana.com, and the browser paywall's
   CORS-enabled solana-rpc.publicnode.com), CoinGecko/DEX Screener/GitHub
   (read-only data), and locally generated wallet bundles. No custodied buyer
   keys are placed server-side or in browser assets. The browser RPC is used
   only for read-only mint/account/blockhash queries needed by the official SVM
   client; wallet signing and settlement remain separate.
5. **Ledger integrity** — file JSON at `data/` (Railway volume + repo seed).
   `recordEarn`/`recordSpend` and the reconciled load paths use synchronous
   temp-file-plus-rename persistence, so mutations and repaired derived units
   have no async gap between load and save. Confirm no alternate writer bypasses
   the atomic path.
6. **Rate limiting** — in-memory Map, 180/min global + 60/min /api. Check bypasses
   (XFF spoofing under `trust proxy 1`, Map exhaustion guard).

## Accepted risks

- qs advisories remain via Express 4; request sizes and the bounded rate limiter reduce practical exposure. Express 5 migration remains queued.
- CORS is open because the API is intentionally public and does not use cookie-based authentication.
- RHC remains a read-only testnet scaffold; no mainnet money path exists.
- DNS resolve/fetch TOCTOU remains a residual SSRF risk. Literal IPv4/IPv6 ambiguity, private-range, redirect, and batch-deadline protections are enforced separately.
- `trust proxy` is intentionally scoped to Railway-only ingress. Direct origin access is blocked, Railway supplies the trusted proxy hop, and spoofed inbound XFF values are not used as the effective client IP. Any ingress change must preserve this invariant.
- Solana browser E2E testing is pending seller USDC associated-token-account provisioning. The browser now performs a loud precheck and does not silently add a user-funded ATA-create instruction or sign an incompatible transaction.

## Operational boundary

- Production is currently **Railway-only**. The `trust proxy 1` setting depends
  on the verified Railway ingress behavior; another host must not be presented
  as equivalent until its forwarded-header behavior is separately configured
  and verified.
- The remaining SSRF limitation is DNS resolve/fetch TOCTOU. Literal IPv4/IPv6
  ambiguity, private-range, redirect, and batch-deadline protections remain
  enforced; this residual is not claimed fixed by the buyer work.

## Operational caveat (not an accepted risk — action stays open)
If historical access to the credential-bearing local `.env` cannot be ruled out, rotate the CDP API key and GitHub token. File mode 0600 protects the current checkout but does not revoke previously copied credentials.

## Out of scope
Profitability opinions, tokenomics, freelance/bounty ops docs.

## How to report
File-by-file findings with severity + exploit sketch + minimal fix. No refactors.
