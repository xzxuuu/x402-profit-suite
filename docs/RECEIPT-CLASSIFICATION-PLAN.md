# Owner-reviewed receipt classifications

Preserve all original earnings and journal entries. Add append-only owner annotations bound to exact earning content. Separate owner tests, internal transfers, external customer receipts, and unclassified records. Only explicitly reviewed external-customer USDC with supporting settlement evidence may count toward the $500 paper treasury gate; missing, conflicting, or changed evidence fails closed. No conversion of USD to USDC.

The owner approved identifying the supplied Base payer as a testing wallet. Four existing legacy ledger entries totaling 0.09 USDC have amount/time-correlated successful Base USDC transfers. Classify these as owner tests, not independent revenue. Transaction-to-API attribution remains inferred. The Solana x402 attempt is owner-reported stopped; no Solana transactions were checked and no rail is enabled.

Handoff is intentionally narrow: a versioned, reviewed receipt bundle ships through the existing release process and is applied at startup, never through a remote mutation endpoint. Exact content fingerprints must match existing records uniquely. Missing/mismatched records are reported and left unclassified. The bundle can only add owner-test exclusions, not external-customer approvals, journal entries, owner milestone outcomes, or executable autonomy runs. Imported evidence is displayed separately from production run history. No private wallet configuration, local files, database copies, or credentials are shipped.

Tests cover owner tests, unknown receipts, internal transfers, customer receipts, currency isolation, stale classifications, duplicate settlement references, conflicts, idempotent bundle replay, incomplete destination data, text-only rendering, and unchanged financial tables. Run the full verification suite and build; inspect the local UI; then deploy and verify the protected production view and gate.

## Implemented handoff

`src/kernel/reviewed-receipts.ts` contains the bounded exclusion receipt `owner-tests-2026-09-19-v1`. Each exact earning fingerprint covers timestamp, source, atomic amount, currency, unit and note, independently of environment-specific row IDs. The corresponding successful Base USDC Transfer logs were checked against the public RPC. Service attribution remains amount/time inference, not cryptographically proven API attribution. Full wallet addresses and local database contents are not included.

Server startup applies the receipt transactionally and idempotently. Missing or ambiguous destination matches remain unclassified; conflicting existing annotations abort the handoff rather than overwrite them. The receipt cannot create external-customer approvals or change accounting. Local application is also available explicitly with `npx tsx src/cli-receipts.ts apply-reviewed --write-mode --confirm`.

Revenue shows both unchanged gross accounting and classification totals. The treasury gate uses exact USDC arithmetic; only owner-reviewed external-customer receipts qualify. Unclassified records do not implicitly qualify. Portfolio signals and decision briefs also require classified external receipts before treating earnings as independent paid demand. No automatic customer classifier or remote classification editor exists in this increment.

The private Revenue view includes the four transaction links and a clearly labeled local-assessment snapshot. This is a release-mediated, owner-approved evidence handoff, not continuous database synchronization. The local run is not inserted into production autonomy history. The stopped-Solana note is owner-reported and does not claim independently verified Solana transaction history. No owner milestone outcome was recorded.

## Local verification

`npm run verify` passed all 121 tests plus frontend safety, wallet reproducibility and database checks; `npm run build` and `git diff --check` passed. Visual inspection confirmed the local Revenue view shows 0.09 USDC across four owner-test records, zero eligible external USDC, the closed paper funding gate, all four transaction links, and the stopped-Solana note.

Before applying annotations locally, saved `data/archive/payments-preflight-OtOmZZ/before-classifications.sqlite`. Fingerprint comparison afterwards confirmed that eight financial tables and both owner review/outcome tables remained unchanged. The original earning and journal records remain intact.

## Production verification — 2026-09-19

Deployed `664f5db8317a2913001c47fbefaf1bf519f22c82`; Railway deployment `949dbcef-98e6-435b-b515-851b58bff8df` reports SUCCESS. Authenticated Revenue view and its overview/proposals JSON requests returned HTTP 200. The new `revenue.js?v=receipts1` asset loaded successfully; no browser warnings/errors were recorded.

The production overview reports four applied exclusions, 0.090000 USDC owner tests, 0.000000 eligible external USDC, `canFund: false`, and `writeMode: false`. Original gross recorded earnings remain 0.09 USDC. Payments is now `validate` with an `investigate` brief. Production autonomy history remains empty; the reviewed local evidence snapshot was not turned into a production run. The four explorer links and owner-reported stopped-Solana note render in the private Revenue view.

This documentation-only post-deployment receipt is committed locally without triggering a second application release.
