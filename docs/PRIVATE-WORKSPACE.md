# Private bh.dev workspace

The owner requested remote private access to the existing BH workspace. The
Railway service now reserves the exact `bh.dev` Host for an authenticated,
read-only console sharing the production database. `api.bh.dev` keeps its
existing public API, payment routes, prices, and Railway ingress behavior.

## Access boundary

Cloudflare Access protects the entire `bh.dev` hostname with one Allow policy
for the owner's exact email. No Everyone, domain-wide, Bypass, or service-token
rule is permitted. Use the existing Cloudflare identity provider for owner
sign-in. Any login credentials or codes are entered by the owner in the browser,
never in chat or application logs.

Railway independently verifies `Cf-Access-Jwt-Assertion` using Cloudflare's
public signing keys, RS256, exact issuer, application audience, expiration,
subject, application token type, and exact configured email. Email headers and
cookies alone are not authorization. Authentication precedes every private
asset and data response, including requests sent directly to the Railway
origin with a forged Host. Invalid or absent configuration returns 503; invalid
or absent identity returns 403. Verification failures never print assertions.

The remote console accepts only GET and HEAD. Local proposal approval and
execution remain available exclusively through the localhost console/CLI.
Remote write mode is rejected at construction. Private responses use no-store;
there is no wildcard CORS on the private app. No private app listener starts as
a side effect of an import. The localhost session value is no longer logged.

## Configuration and rollout

1. Create a Cloudflare Access self-hosted application for exactly `bh.dev`,
   covering all paths, with the owner-only email policy and a 30-minute session.
2. Set these non-secret Railway configuration values for that application:
   `OPS_ACCESS_TEAM` (team slug), `OPS_ACCESS_AUDIENCE` (application AUD), and
   `OPS_OWNER_EMAIL` (sole owner). These are identifiers, not access credentials.
3. Deploy the verified commit to the existing Railway service. Add `bh.dev` as
   a custom domain targeting its existing HTTP port; use the DNS target Railway
   supplies. Keep `api.bh.dev` DNS and payment resource configuration unchanged.
4. Point the apex Cloudflare record to that Railway domain with proxy enabled.
   Cloudflare is an identity gateway, not a second application host. Railway
   remains the deployment boundary. Never remove Access to troubleshoot access.
5. Verify anonymous `bh.dev` requests reach sign-in and cannot obtain assets or
   data; direct-origin requests with Host `bh.dev` and no valid assertion fail.
   Verify owner sign-in renders real production data. The owner completes any
   login challenge. Do not collect cookies or tokens to test authenticated APIs.
6. Verify the existing public health, pricing, stats, and homepage; do not call
   paid routes. A green deployment alone does not prove owner sign-in works.

If configuration is incomplete, leave access denied and report the missing
step. Revert to the preceding commit to remove remote serving; never bypass
the identity gate as a rollback. Keep Cloudflare Access protecting the hostname.

## Review coverage

Synthetic local tests cover signed owner acceptance, wrong identity, wrong
issuer/audience, expired or missing expiry, future not-before, altered payload,
service-token rejection, missing/oversized assertion, malformed team configuration,
write refusal, missing configuration, and exact hostname matching. They use
generated ephemeral fixture keys, no network, and no application server.

This is an explicit extension of the former localhost-only boundary at the
owner's request. Accepted public API residuals remain unchanged. The private
Cloudflare-to-Railway path is not used for payment resource construction.
