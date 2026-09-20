# BH Algorand challenge preparation

Status: local product prototype, not an entered or payment-enabled project.
Late entry is assumed possible at the owner's direction; organizer confirmation
is still outstanding. Production remains Base-only on Railway.

## Entry draft

**Being Human README Reports** gives developers and agents a structured checklist
of missing documentation sections, concrete follow-up actions, and a hash of the
source README. The proposed Standard Entry sells one report per request. It
builds on BH's existing README service and private accounting system.

The local prototype detects installation, usage, configuration, testing, and
license signals. It ignores fenced examples and HTML comments. This is a
heuristic triage report, not a security audit or certification. It does not
verify that commands work. The pure builder labels supplied provenance as
unverified; the GitHub adapter adds separately identified acquisition evidence.

The product and its independent synthetic demonstration are documented in
[`README-REPORTS.md`](README-REPORTS.md). This prototype is separate from the
challenge's payment integration and does not need a server, wallet, database, or
network to demonstrate report behavior.

The read-only acquisition command can now produce a report from a public GitHub
repository at an exact commit:

```sh
npx tsx src/challenge/fetch-report.ts <owner/repo> <full-lowercase-commit-sha>
```

It makes two unauthenticated GETs to api.github.com, with a shared 10-second
deadline, a 512 KiB response limit, redirect refusal, and a 256 KiB decoded
README limit. It checks commit identity reported by GitHub, canonical Base64,
byte count, UTF-8, and the Git blob SHA. It does not download returned URLs,
follow README links, execute source text, or fetch repository license metadata.
The acquisition evidence is API-observed, not independent commit-tree proof.
Raw source text and remote errors are excluded from CLI output. GitHub's public
rate limit applies. The original synthetic product provenance remains distinct
from the acquisition evidence.

Demo narrative: inspect the missing configuration/testing/license findings;
add those sections in a synthetic fixture; rerun the report; show changed
findings and source hash. Do not represent this as an Algorand payment demo.

## Official template assessment

Reviewed 2026-09-14, reference commit
`585bc8d58a0332867cff24d3b34753eab926b942` of
[Algorand Foundation x402-demo](https://github.com/algorandfoundation/x402-demo).
The basic tutorial server uses Hono, `@x402/avm` ExactAvmScheme,
`@x402/core` HTTPFacilitatorClient, and `@x402-avm/extensions` Bazaar registration.
Its manifest declares core/AVM/Hono x402 packages ^2.11.0 and AVM extensions
^2.6.1. BH's installed core/Express/extensions versions are 2.25.0.
Compatibility has not been established; do not copy the tutorial's extension
type assertion as proof of compatibility. No package has been added.

Use official AVM verification/settlement, not custom transaction signing or a
boolean supplied by the caller. Keep a future challenge host adapter isolated
from src/server.ts and reuse the pure product builder. Hono is not necessary
merely to reuse the product; transport selection follows SDK compatibility tests.

The challenge requires GoPlausible, Algorand Mainnet USDC ASA 31566704,
Bazaar discovery with x402-global-challenge, and a completed paid response.
The tutorial starts on Testnet (USDC ASA 10458941). Use SDK network constants;
do not guess CAIP-2 network identifiers. Account funding and USDC opt-in are
separate on-chain setup actions. Never print account secrets.

Sources:
- [Build and submission guide](https://algorand.co/blog/the-x402-global-challenge-is-live-how-to-build-submit-your-entry)
- [Official server](https://github.com/algorandfoundation/x402-demo/blob/585bc8d58a0332867cff24d3b34753eab926b942/x402-basic-tutorial/server/index.ts)
- [Official manifest](https://github.com/algorandfoundation/x402-demo/blob/585bc8d58a0332867cff24d3b34753eab926b942/x402-basic-tutorial/server/package.json)
- [Official rules](https://algorand.co/hubfs/Hackathon%20Terms%20and%20conditions/x402%20competition%20Official%20Rules_Sep3rd26_.pdf)

## Remaining implementation and launch gates

1. Pin and test an isolated official AVM dependency set. Verify extension/API
   compatibility, amount encoding, exact network/asset/recipient binding,
   failed settlements, replay behavior, and sanitized errors using fixtures.
2. Bounded GitHub retrieval is implemented for an explicitly supplied commit.
   Before launch, decide whether branch resolution and separate license evidence
   justify additional requests. The legacy Base retrieval remains unchanged.
3. Connect the product to the official middleware only after those tests pass.
   Specify how settled-but-failed deliveries are audited and recovered.
4. Prepare the exact Railway service/domain, recipient public address, chosen
   price, deployment diff, rollback, and capped setup/test transactions for
   owner approval. No Algorand public route or funds movement is authorized by
   this preparation document. Do not reuse the Base settlement repository for
   Algorand receipts: design chain-specific keys and accounting explicitly.
5. After approval, validate Testnet then Mainnet, verify settlement and Bazaar
   listing, and prepare a redacted evidence bundle. Submit only with approval
   of the exact form and public material. The private repository is not a
   submission artifact.

## Adoption experiment

Target maintainers and agent builders who assess repository onboarding. Prepare
two synthetic before/after reports and a reproducible demonstration. Seek
feedback on usefulness before expanding the feature set. Track external paid
customers, repeat usage, failed deliveries, and settled revenue separately from
test calls. Outreach remains human-approved; no contact has been made.

No prize probability or revenue is assumed. Repeated self-payments and artificial
volume are not an acquisition strategy. The proposed $200 remains unspent.

The paired local demonstration now makes the before/after behavior reproducible.
It demonstrates how three documentation section signals change; it does not
show that the commands or license terms are correct or that maintainers find the
report useful. Feedback and any live customer evidence remain outstanding.
