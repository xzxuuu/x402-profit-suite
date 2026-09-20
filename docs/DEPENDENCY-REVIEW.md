# Dependency review — 2026-09-20

This review follows the older build note in `ADMIN-VERIFICATION.md` that
reported 11 npm audit findings without triage.

## Changes

- Updated Express within the existing v4 line from 4.22.2 to 4.22.3. Its
  compatible `qs` dependency is 6.16.0, which clears the two current `qs`
  advisories without a major upgrade.
- The public payment server offers Base only. Removed the unused experimental
  Phantom/Solana payer from the hosted payment-page source and regenerated
  `public/paywall.js`; the generated bundle is now EVM-only. Its size decreased
  from 2,298,789 bytes to 1,007,170 bytes.
- Moved `@solana/spl-token` and `@solana/web3.js` to `devDependencies`. They
  remain available to the local security fixtures and bundle build. The
  Dockerfile builds with development packages, then prunes them before the
  runtime image. No Base payment route, seller, amount cap, or settlement policy
  changed.

## Audit result

After the change, `npm audit --omit=dev` reports zero findings. The runtime
image's production dependency graph excludes `@solana/spl-token`,
`@solana/web3.js`, `bigint-buffer`, `jayson`, `stream-json`, and the affected
`uuid` v8 package.

The full developer dependency tree still reports nine findings (six moderate,
three high), all through the legacy Solana wallet test/tooling packages. The
high-severity `bigint-buffer` advisory has no patched release listed by GitHub;
the npm fix suggestions downgrade `@solana/spl-token` or `@solana/web3.js` to
unrelated-looking pre-1.0 versions, so those suggestions were not applied.
Those libraries remain dev-only for isolated tests. This is a production
runtime reduction, not a claim that the full development dependency tree is
vulnerability-free.

References: [bigint-buffer advisory](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg),
[qs array-limit advisory](https://github.com/advisories/GHSA-x5fp-wj9c-mxmx),
[qs isBuffer advisory](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g).
