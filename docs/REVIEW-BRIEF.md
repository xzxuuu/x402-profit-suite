# Codex security review — closure and operating boundary

Repo: private. Stack: Node 22 + TypeScript + Express 4 + x402 v2, Railway
volume, SQLite kernel. Live: `https://bh.dev`, Base only. No Solana public
payment path.

## Closure state

Round-two #17 and the round-three seed/empty-volume extension remain closed:
ledger-derived unit books are rebuilt from source rows before a compatibility
load returns, and SQLite first boot/empty-volume initialization journals the
opening state transactionally. The buyer remains dry-run by default, requires
explicit `--spend`, requires `--confirm-mainnet` for mainnet, enforces the
fixed 100,000 atomic-unit ($0.10) ceiling, and uses official x402 v2 clients.

The browser wallet implementation is built into same-origin static bundles
with a generated dependency-version/SHA-256 manifest. There is no executable
jsdelivr residual. `script-src` is same-origin without `unsafe-inline`.

The modular operating system now uses a pinned `better-sqlite3` kernel with
WAL, `synchronous=FULL`, foreign keys, bounded busy timeout, `BEGIN IMMEDIATE`,
numbered migrations, source-file hashes, read-only migration archives,
double-entry journal lines, proposals, approvals, events, artifacts, source
snapshots, meter events, unit manifests, and process job locks. The public API
paths and prices are unchanged.

## Regression scope

Owner-requested boundary extension: `bh.dev/admin/*` and
`bh.dev/workspace-api/*` support remote read-only workspace access behind
Cloudflare Access and independent origin JWT verification. The root company
site and branded `/login` handoff are public.
See `docs/PRIVATE-WORKSPACE.md` for gates and rollout evidence requirements.
The public API host retains its existing payment and ingress boundary.

1. Buyer/browser payment boundary: exact x402 v2, official USDC, exact selected
   network, configured recipient, same-origin resource, safe target URL,
   redirect refusal, fixed amount cap, and POST method/body preservation.
2. Key handling: `.env` is ignored by Git and Docker; dry runs never load buyer
   credentials; diagnostics and model telemetry redact secrets.
3. SSRF surface: URL summarization resolves and blocks private ranges per hop,
   refuses redirects, caps response size, and applies the batch deadline. The
   DNS resolve/fetch TOCTOU limitation remains explicit.
4. Trust boundaries: CDP facilitator, public RPCs, GitHub/CoinGecko/DEX reads,
   local wallet bundles, and allowlisted source adapters. No custodied buyer
   keys or model credentials are placed in browser assets or the repository.
5. Ledger integrity: compatibility functions project from SQLite repositories;
   mutations are synchronous transactional writes; journal entries are
   balanced; seller settlement is verified, recipient-bound, capped, and
   duplicate-safe by external reference.
6. Limiting and ingress: per-policy limiter stores remain isolated and bounded;
   `trust proxy 1` is preserved for Railway-only ingress.
7. Control plane: local writes only, read-only by default, exact proposal hash,
   approval/expiry/idempotency checks, no financial execution, no arbitrary URL
   connector, and no public admin route. The admin overview uses an explicit
   field allowlist, and its GET handlers perform no catalog synchronization or
   other database writes.

## Accepted risks

- Express 4/`qs` advisories remain; request-size limits and bounded limiters
  reduce practical exposure. Express 5 remains queued.
- CORS is open because the API is intentionally public and does not use
  cookie-based authentication.
- RHC remains a read-only testnet scaffold; no mainnet money path exists.
- DNS resolve/fetch TOCTOU remains a residual SSRF risk. Literal IPv4/IPv6
  ambiguity, private-range checks, redirect refusal, and batch deadlines are
  enforced separately.
- Production ingress is Railway-only. The `trust proxy 1` invariant depends on
  Railway's verified forwarded-header behavior; another host is not equivalent
  until separately configured and verified.
- Markets and treasury are intentionally paper/read-only. Social, freelance,
  and bounty external writes are not enabled until individually allowlisted and
  approved.

No accepted-risk item is changed by the SQLite/control-plane work. Any future
ingress, CDN, payment rail, public route, or connector change requires a new
review.

## Operational caveat (still open)

If historical access to the credential-bearing local `.env` cannot be ruled
out, rotate the CDP API key and GitHub token in their dashboards. File mode
0600 protects the current checkout but does not revoke previously copied
credentials.

## Out of scope

Profitability opinions, tokenomics, unapproved targets, unauthorized scanning,
weaponization, exploit brokerage, unattended financial execution, and public
admin APIs.

## How to report

File-by-file findings with severity, exploit sketch, and minimal fix. Closed
findings should not be reopened without new evidence.
