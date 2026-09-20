# Private bh.dev workspace

The owner requested remote private access to the existing BH workspace. The
Railway service uses one custom domain, `bh.dev`, for a public company site, an
authenticated read-only console at `/admin/`, and the existing public API. The owner approved replacing
`api.bh.dev` to fit the trial's one-custom-domain limit. Clients must migrate
from `https://api.bh.dev/api/...` to `https://bh.dev/api/...` after cutover.

## Access boundary

Cloudflare Access protects `/admin*` and `/workspace-api*` with one Allow policy
for the owner's exact email. The root site and `/login` are public. Existing
public services remain available at `/api/*`, `/health`, `/pricing`, `/stats`,
and `/paywall.js`.
The owner application must never have Everyone, domain-wide, Bypass, or
service-token rules. Use the existing Cloudflare identity provider for owner
sign-in. Any login credentials or codes are entered by the owner in the browser,
never in chat or application logs.

Railway independently verifies `Cf-Access-Jwt-Assertion` using Cloudflare's
public signing keys, RS256, exact issuer, application audience, expiration,
subject, application token type, and exact configured email. Email headers and
cookies alone are not authorization. Authentication precedes every private
asset and data response, including requests sent directly to the Railway
origin with a forged Host. Invalid or absent configuration returns 503; invalid
or absent identity returns 403. Verification failures never print assertions.

Private data and local mutation endpoints use `/workspace-api/*`, never `/api/*`.
Private browser assets use `/admin/*`. Railway applies origin JWT verification
to both prefixes and keeps legacy `/identity`, `/ledger`, and `/risk` paths
behind the same gate so the routing change cannot expose them. The existing
paywall bundle remains public so buyers can load the browser payment interface.

The remote console accepts only GET and HEAD. Local proposal approval and
execution remain available exclusively through the localhost console/CLI.
Remote write mode is rejected at construction. Private responses use no-store;
there is no wildcard CORS on the private app. No private app listener starts as
a side effect of an import. The localhost session value is no longer logged.

## Configuration and rollout

1. Configure the Cloudflare Access self-hosted application for the two specific
   paths `bh.dev/admin*` and `bh.dev/workspace-api*`, with the owner-only email
   policy and a 30-minute session. Both path rules must share the application
   audience used by Railway verification.
2. Set these non-secret Railway configuration values for that application:
   `OPS_ACCESS_TEAM` (team slug), `OPS_ACCESS_AUDIENCE` (application AUD), and
   `OPS_OWNER_EMAIL` (sole owner). These are identifiers, not access credentials.
3. Deploy the verified commit to the existing Railway service. Replace its
   `api.bh.dev` custom-domain binding with `bh.dev`, targeting the existing HTTP
   port. Use the DNS target Railway supplies. Set `PUBLIC_BASE_URL=https://bh.dev/api`
   for future discovery artifacts; existing payment middleware constructs the
   payment resource from the request's HTTPS origin and path.
4. Point the apex Cloudflare record to that Railway domain with proxy enabled.
   Cloudflare is an identity gateway, not a second application host. Railway
   remains the deployment boundary. Never remove Access to troubleshoot access.
5. Verify anonymous `/` and `/login` requests render public pages; anonymous
   `/admin/` and `/workspace-api/overview` requests reach sign-in and cannot
   obtain assets or data. Direct-origin requests with Host `bh.dev` and no valid
   assertion fail. Verify owner sign-in renders real production data. The owner completes any
   login challenge. Do not collect cookies or tokens to test authenticated APIs.
6. Verify public health, pricing, stats, root, login, and the private admin; do not call
   paid routes. A green deployment alone does not prove owner sign-in works.

If configuration is incomplete, leave access denied and report the missing
step. Revert to the preceding commit to remove remote serving; never bypass
the identity gate as a rollback. Keep Cloudflare Access protecting both private path prefixes.

## Authentication decision

The public `/login` page does not collect credentials. Its only action enters
Cloudflare Access, which issues the assertion Railway verifies. Sign-In with
Ethereum is deferred. A production SIWE flow would add nonce issuance and
single-use storage, exact domain and URI checks, signature verification,
allowlisted owner-address authorization, secure sessions, logout, rate limits,
and remote POST endpoints. For a sole owner this duplicates the established
email identity boundary without adding a distinct authorization requirement.
Reconsider SIWE if a future client portal needs wallet-native identities or if
an owner-controlled address is deliberately required as a second factor.

## Workspace navigation

The primary views are Overview, Crypto Intelligence, Authorized Security, and
Archive. Previous Portfolio, Revenue, Work, Activity, Evidence, and System views
remain reachable through Archive. Overview attention links select only current
Crypto Intelligence or Authorized Security work.
Within a selected Portfolio unit, supporting-record links open unit-filtered Audit,
Autonomy, or Evidence views. These bookmarks survive a page reload:

- `#portfolio/unit/data`
- `#activity/audit/unit/data`
- `#activity/runs/unit/data`
- `#evidence/unit/data`

Browser Back returns to the selected unit. Activity filters only the latest 20
audit events or ten runs; Evidence filters only the latest 20 artifact summaries.
A unit absent from that loaded history remains selected and shows no matches.
This does not establish that the unit has no older history. Changing a destination
filter leaves linked-unit mode; it does not change any business record.

Revenue keeps accounting earnings, job workflow values, and API meters separate.
Evidence hashes are stored identity, not independent byte verification. Autonomy
quote ages describe the recorded decision time, not current market freshness.
Refresh is explicit; failed datasets clear rather than silently showing stale
records. Authentication failure clears private content and offers sign-in again.
System separates session receipt status, server-reported operating policy, and
recorded release notes. Receipt times use UTC and apply only to this browser
session. They are not service-health checks. Build notes are versioned history,
not a live deployment feed. Refreshing or partially loaded data cannot display
local decisions as enabled; sign-in expiration clears the receipt details.

## Review coverage

Synthetic local tests cover signed owner acceptance, wrong identity, wrong
issuer/audience, expired or missing expiry, future not-before, altered payload,
service-token rejection, missing/oversized assertion, malformed team configuration,
write refusal, missing configuration, and exact hostname matching. They use
generated ephemeral fixture keys, no network, and no application server.

This is an explicit extension of the former localhost-only boundary at the
owner's request. Cloudflare proxies the unified hostname to Railway; keep HTTPS
to the origin and the Railway `trust proxy 1` setting. Client IP-based limits
may group callers by the Cloudflare proxy as observed by Railway. Do not expand
proxy trust or trust arbitrary forwarded headers to compensate. Existing SSRF,
financial-execution, and payment-policy limits remain unchanged.
