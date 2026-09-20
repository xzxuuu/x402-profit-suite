# Revenue Pipeline v1

The pipeline records and ranks revenue hypotheses across all nine operating
units. It is intentionally separate from freelance jobs and proposals, API
meter events, paper positions/P&L, and accounting earnings. A pipeline row or
posted bounty amount is never recognized as revenue or as a probability of
being paid.

## Evidence and policy

- Selection is deterministic. It considers eligibility first, then known
  time-to-cash, delivery readiness, repeatability, effort, cost uncertainty,
  risk, and a stable offer-key tie-break. Unknown time, effort, and payer
  repeatability stay explicitly unknown; they are not model estimates.
- Crypto market context is read from the existing allowlisted public
  CoinGecko simple-price endpoint. It is current only for 24 hours and cannot
  establish token safety, legal status, liquidity, or expected return.
- Security discovery reads the existing allowlisted TaskBounty public task
  endpoint. A security-tagged listing can enable a local triage note only when
  its status is explicitly open, it contains a positive source-listed
  `bounty_cents` amount, and a local active authorization has program
  `TaskBounty`, the exact listing URL in scope, `read-only-recon` among its
  allowed methods, no active matching out-of-scope rule anywhere in the
  register, and an unexpired authorization. Missing status remains unknown;
  contradictory duplicate listings or scope registrations fail closed. The
  source-listed amount is context, not expected earnings or complete verified
  terms; currency, KYC, eligibility, PoC, and payout conditions need manual
  review. “Eligible” means eligible for a local triage artifact only. The
  scanner never visits the task URL, tests a target, submits a report, or
  contacts a program.
- Buyer evidence requires a recent (`<= 90` days) Base USDC earning classified
  through the finalized-settlement review path as an independent external
  customer receipt. Both the earning date and its local review date must be
  recent. Owner tests, API meters, stale classifications, conflicting
  classifications, bounty ceilings, paper trades, and paper P&L cannot satisfy
  this gate.
- A paused or killed unit is ineligible. The selected unit is rechecked, along
  with its evidence and authorization, immediately before local artifact
  creation. A missing or stale source or a contradictory receipt causes a
  skip.

The runner records the input snapshot SHA-256, unit opportunities, evidence
freshness, pricing hypotheses, known and unknown costs, owner input, policy
gates, verdict, and an optional local artifact receipt in separate
`import_records` collections. It does not write `earns`, `spends`, `trades`,
`journal_lines`, proposals, prices, or route metadata. Every run records that
messaging, report submission, publication, route/price changes, spend/signing,
trading/deposits, and accounting entries were all disabled.

## Running and viewing

The in-process schedule is **off by default**. To manually run once for the
current Amsterdam day from the local repository:

```bash
npm run pipeline -- once
```

The command reserves the same durable `scheduled:YYYY-MM-DD` idempotency key
used by the app scheduler. Re-running it that day returns the existing record
and does not fetch sources or create a second artifact. A run that remains in
`running` after a process interruption is treated as reserved for that day;
the next daily key is eligible on the next local date.

The daily timer uses Europe/Amsterdam civil time (including daylight-saving
changes), a SQLite-backed job lock, and a persisted per-day key. It runs inside
the existing Railway web-app process, not a separate cron service. Enable it
only after deploying and verifying the read-only Revenue view at
`/admin/#revenue`:

```text
REVENUE_PIPELINE_SCHEDULE_ENABLED=1
```

The Railway service must remain a single app replica while SQLite is the lock
and idempotency store. Multiple isolated SQLite volumes would not coordinate
the daily reservation. Remove the variable or set it to `0` to disable the
timer. The scheduler does not start an immediate run when the web process
starts; its next attempt is at the next 09:00 Europe/Amsterdam.

The private overview projects only bounded display fields. Raw authorized
scopes, target names, task URLs, artifact paths/metadata, or source payloads
are not returned by the admin API. The browser renders all evidence as text
and clears it when access is lost. The public homepage, paid API catalog,
prices, and route definitions are unchanged.

## Release checks

```bash
npm run verify
npm run build
```

Tests use injected source readers and do not contact public sources. They
cover deterministic ranking, Amsterdam/DST scheduling, missing/stale/
conflicting evidence, paused units, exact security scope and expiry,
  duplicate/restarted scans, artifact failure, ledger/meter separation, the
read-only overview, and text-only UI rendering. No automatic external sender,
paid model, acquisition spend, live trade, yield deposit, wallet signing,
public disclosure, or bounty submission is part of this release.
