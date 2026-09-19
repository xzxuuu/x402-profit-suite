# Next increment: receipt review workflow

New receipts remain unclassified until explicitly reviewed. Add a bounded read-only queue inside Revenue and a local CLI; no new page, scheduler, remote write endpoint, customer acquisition claim, or owner milestone outcome.

- Reuse one classification resolver for the funding gate and queue. Changed, ambiguous or conflicting evidence stays outside external revenue.
- Queue shows totals plus the latest 20 records with amount, currency, date, unit, content fingerprint and missing prerequisite. No raw notes, wallet addresses, internal IDs or settlement references in the remote queue.
- Local `receipts list` shows the matching local earning ID. `receipts classify` requires an exact snapshot fingerprint, class, transaction, `--write-mode --confirm`, and explicit attribution confirmation. External customers additionally require independent-payer confirmation.
- Before annotation, independently read the exact Base USDC settlement, sender, recipient, amount and log index. Preserve the existing $0.10 settlement cap. Require canonical finalized receipt evidence, reject unsupported currencies, and recheck the earning immediately before the append-only write. No new earnings or financial entry is created.
- Test missing flags before database access, stale snapshots, failed/malformed/wrong-chain receipts, amount/recipient mismatch, finality, duplicate settlement use, repeat requests, and pause policy. Retain closed financial execution. Run full verification and browser checks; do not execute a real classification without the specific owner attestations.

This increment prepares the review workflow; it does not obtain an independent customer. The existing local milestone remains open.

## Operator usage

`HOLDCO_DB_PATH=/absolute/path/to/holdco.sqlite npm run receipts -- list` opens an existing database read-only. It does not create or migrate one. The local database and production database are separate; this command does not synchronize them.

To annotate an already-recorded earning, use `npm run receipts -- classify <earn-id> <category> --fingerprint <sha256> --tx <transaction-hash> --confirm-attribution --write-mode --confirm`. Only `external_customer` additionally requires `--independent-payer`. These flags attest business attribution and payer independence; blockchain verification cannot establish either fact. The configured `PAY_TO` recipient cannot be overridden on this command. Prior annotations are immutable; conflicts require investigation, not overwriting.

The shared Base settlement verifier now requires finality, including for the existing reconciliation command. A recent transfer may need to wait before verification succeeds. The existing $0.10 cap is unchanged, not an authorization to spend. Unsupported currencies and larger receipts remain pending for separate review.

## Local verification

All 128 tests, TypeScript checks, frontend checks, wallet reproducibility checks, database checks, and the production build passed. The read-only local queue contains zero pending records. No live classification or owner milestone outcome was submitted.

## Production verification — 2026-09-19

Release `d21961cacb6db80c8f28649618043d765b4f3b16` deployed successfully as Railway deployment `72a49a4c-99e3-4e57-bc23-faf31f3700ff`. The authenticated Revenue page showed the new disclosure, zero pending receipts, four owner-test records totaling 0.09 USDC, zero eligible external USDC, and the funding gate closed. Existing owner sign-in resumed normally after session refresh. A populated synthetic queue was inspected locally and its temporary server stopped. The read-only finalized verifier independently rechecked the previously reviewed 0.02 USDC transfer at block 51218445, log index 339; no annotation or accounting entry was created.
