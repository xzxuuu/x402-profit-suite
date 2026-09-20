# Being Human ⊙

The approved single-domain layout uses `https://bh.dev/` for the public company
site, `https://bh.dev/api/...` for the existing paid services, and
`https://bh.dev/admin/` for the owner-only workspace. The branded `/login` page
hands authentication to Cloudflare Access; private workspace data remains under
`/workspace-api/*`. See
[private workspace rollout](docs/PRIVATE-WORKSPACE.md) for cutover requirements.

Crypto intelligence and explicitly authorized security research are the active
focus. The existing Base x402 routes and shared accounting, evidence, policy,
and audit systems remain supporting infrastructure. The private workspace
opens on Overview, Crypto Intelligence, and Authorized Security; earlier
portfolio, revenue, work, and system views are retained in Archive for
historical review. Freelance acquisition, growth campaigns, general Labs
experiments, and Treasury/yield concepts are archived, not deleted. Paper
markets remain bounded crypto research and are not an operating-revenue lane.
See [the current portfolio focus](docs/PORTFOLIO-FOCUS.md) and
[archive index](docs/ARCHIVE-INDEX.md).

The local Research Agent is an owner-started, deterministic, one-shot collector
for a small public crypto reference and a bounded static review of this
repository's TypeScript source. It can save source-linked local artifacts; it
does not trade, sign, test third-party targets, submit reports, publish, message,
or spend on model services. See [Research Agent v1](docs/RESEARCH-AGENT.md).

The operating rule is:

> Read → score → propose → human approval → narrowly execute → record evidence.

The next build increments prioritize source-linked crypto intelligence and
authorized defensive security. Existing general-purpose APIs remain available
without implying a new acquisition campaign. Markets stay paper-only. There is
no unattended financial execution, wallet custody, arbitrary-URL action
connector, or public admin API.

## Quickstart

Node 22 is required. The supported production image is Debian-slim because the
SQLite driver is native.

```bash
npm ci
cp .env.example .env
npm run verify
npm run build
npm run db:migrate -- --source ./data
npm run db:check
npm run dev
```

With `X402_ENV=development`, leaving seller CDP keys unset keeps the existing
development-only free mode. Production refuses to boot without valid seller
credentials, a valid Base recipient, and a completed database migration; it
cannot fall back to free mode.

The public routes and prices are unchanged:

- `GET /api/summarize` — `$0.03`
- `GET /api/github-stats` — `$0.02`
- `GET /api/signal-pack` — `$0.05`
- `GET /api/readme-audit` — `$0.03`
- `POST /api/summarize-batch` — `$0.10`
- `GET /api/arb-scan` — `$0.05` (paper signal)
- `GET /api/treasury-quote` — `$0.02` (legacy read-only compatibility route;
  Treasury is archived and no deposits or yield execution are enabled)

Production advertises Base mainnet only. Solana is not a public payment rail
in this release.

## Guarded buyer

Buyer commands are dry-run by default. Dry run fetches and validates one 402
response and prints only public payment metadata. It does not load a private
key, create a signer, call a signing method, or retry with payment.

```bash
# Base Sepolia dry run
npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base-sepolia

# Base Sepolia spend: the key is read from the local process environment only
EVM_PRIVATE_KEY=0x... npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base-sepolia --spend

# Mainnet requires both explicit flags
EVM_PRIVATE_KEY=0x... npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base --spend --confirm-mainnet

# POST method/body survive the official x402 retry
npm run paytest -- https://api.example.com/api/summarize-batch --network base-sepolia --method POST --body-file ./fixtures/batch.json
```

`--network` is mandatory. The fixed ceiling is 100,000 atomic USDC units
($0.10), and no CLI option or environment variable can raise it. Only x402 v2,
the `exact` scheme, official six-decimal USDC, the selected network, the
configured recipient, the exact requested resource, HTTPS (or loopback HTTP
for local tests), and redirect-free requests pass the buyer policy.

The browser paywall uses locally built wallet bundles. It has no runtime CDN
script dependency and does not contain keys or server configuration.

## Private control plane

SQLite lives at `data/holdco.sqlite` on the Railway volume. Runtime mutations
use `BEGIN IMMEDIATE`, WAL, `synchronous=FULL`, foreign keys, and a bounded
busy timeout. Original JSON/JSONL files are imported once, hashed, and kept as
read-only migration evidence under the database archive.

```bash
# Import current legacy history; safe to repeat after a source change
npm run db:migrate -- --source ./data
npm run db:check

# Localhost-only console; read-only by default
npm run ops
npm run ops -- --write-mode

# Unit lifecycle; list/show are read-only, status changes require both flags
npm run units -- list
npm run units -- show data
npm run units -- set data paused --write-mode --confirm --reason "pause for review"

# Read → score → propose, once by default; never executes external writes
npm run cycle -- --unit payments,data,freelance --once

# One bounded Pons V2 discovery scan; read-only RPC, no signing or trading
npm run pons -- scan
# Optional local evidence snapshot
npm run pons -- scan --record

# Proposal lifecycle
npm run proposals -- list
npm run proposals -- show <proposal-id>
npm run proposals -- approve <proposal-id> --reason "reviewed locally"
npm run proposals -- execute <proposal-id>
npm run proposals -- expire
npm run notes
npm run portfolio -- list
npm run portfolio -- debt # read-only review obligations
npm run portfolio -- brief payments # read-only evidence-backed decision brief
npm run effort -- summary # last 30 days, recorded minutes by unit
npm run effort -- list # local entry history, including voids
npm run effort -- log data 45 2026-09-20 research --key data-review-2026-09-20 --write-mode --confirm
npm run effort -- void <effort-entry-id> --key correction-1 --write-mode --confirm
npm run autonomy -- once # owner-triggered, duplicate-safe local assessment + shadow decisions
npm run autonomy -- list # recent audited runs; no remote write endpoint
npm run research -- once # one-shot local crypto reference + repository source review
npm run research -- once --key review:2026-09-20 # explicit idempotency key; repeats return the saved run
npm run research -- list # recent run summaries
npm run research -- show research-11111111-1111-4111-8111-111111111111 # verified, bounded local evidence summary; read-only
# Advisory owner review; does not change budget or unit status
npm run portfolio -- review payments increase_attention --period 2026-Q3 --thesis "Small paid APIs can become repeatable distribution." --milestone "Three reconciled customer payments." --rationale "Repeatability still needs proof." --next-review 2026-12-15 --write-mode --confirm
# Close the milestone without changing the unit's status or budget
npm run portfolio -- outcome <review-id> achieved --note "Three payments reconciled." --evidence artifact:receipt-rollup-v1 --write-mode --confirm
npm run audit -- list 20
npm run evidence -- list 20

# Revenue reconciliation uses a verified public Base transaction and rejects duplicates
npm run reconcile -- base <base-transaction-hash>
```

The console's revenue overview separates all-time recorded earnings by source and
currency. The responsive workspace includes section navigation, a freelance
next-action queue (up to 20 open jobs), readable proposal summaries with
expandable technical evidence, catalog-bounded API performance cards, and
explicit loading/disconnection states. Product performance uses exact integer
meter values and labels completed responses as operational evidence because
probes can be counted; it does not present those values as independently
verified settlements or recorded earnings.
An operating-boundary panel makes workspace access, write mode, the public
payment rail, and disabled financial execution visible beside the operating
data. The overview response is an explicit display-only projection: it omits
raw ledger state, catalog records, job scopes and titles, security targets,
asset positions, process locks, policy internals, and other repository fields
the homepage does not render. Product catalog synchronization runs once during
process startup; overview and product reads do not write to SQLite.
The recent audit trail shows only bounded lifecycle metadata. Event payloads,
evidence references, idempotency keys, and internal identifiers remain outside
the homepage and the `audit-summary-v1` CLI output.
The evidence library replaces full artifact records in the overview with
content-addressed summaries. It retains unit, kind, schema, retention, time,
and SHA-256 while excluding paths, arbitrary metadata, internal IDs, and file
contents. A stored hash identifies the recorded artifact; it does not prove
that current file bytes were revalidated.
All displayed records use text rendering; no external fonts or scripts load.
Its accounting view preserves six-decimal precision and shows current freelance
amounts alongside the next-action queue. Job values and request counts (including
probes) are not earnings. Recorded earnings are not independently verified receipts.
Funding and paper results are excluded. The overview reads a consistent SQLite
snapshot without changing records; it performs no financial or external actions.

The console binds to `127.0.0.1` on port `8403` by default. The public Express
server exposes neither its files nor its mutation endpoints. Write mode still
requires a same-origin browser session, proposal hash, expiry, and idempotency
key, while the local `units set` command requires explicit `--write-mode` and
`--confirm` flags. Paused or killed units cannot create proposals, run cycles,
or start execution of already-approved proposals. Blocked execution leaves the
approval intact; an explicit reactivation permits execution if the proposal
and approval are still valid. Status changes do not cancel execution already
in progress.
Owner-only remote read access at `bh.dev` is supported through Cloudflare Access
and independent origin JWT verification; it denies access until configured.
Remote mutations remain disabled. See [private workspace setup](docs/PRIVATE-WORKSPACE.md).

The private Pons monitor observes one Robinhood Chain V2 factory. It records
launch evidence only; deployment provenance remains `observed-code-only` and
no simulated or real trading profits are produced. See
[`docs/PONS-MONITOR.md`](docs/PONS-MONITOR.md) for limits and source references.

## Unit map

Earlier challenge and offer concepts are preserved for context; they are not
active product priorities. Local Algorand challenge preparation is documented in
[`docs/ALGORAND-CHALLENGE.md`](docs/ALGORAND-CHALLENGE.md). Its synthetic README
report demo (`npx tsx src/challenge/demo.ts`) performs no network or payment
operations. The challenge prototype is not connected to a public route.

- `kernel` — shared policy, migrations, evidence, accounting, and locks.
- `payments` — supporting Base x402 routes, meter/product reconciliation, settlement
  receipts.
- `data` — Crypto Intelligence: source-backed reports and artifacts.
- `security` — Authorized Security: exact written scope only; no arbitrary
  scanning or offensive tooling.
- `markets` — bounded, paper-only crypto research; never live execution or revenue.
- `freelance`, `growth`, `labs`, `treasury` — archived operating units. Historical
  records remain readable; new work requires explicit audited reactivation.

Model providers are optional and provider-neutral. The default deterministic
mock is sufficient for local tests. Provider credentials come from the host
environment or secret manager and are never committed, persisted in prompts,
printed, or bundled.

The Research Agent v1 does not call a model provider; its run records model
metadata as `null`. It is local CLI functionality only and is not exposed as a
server mutation endpoint or scheduled job.

## Existing compatibility commands

```bash
npm run ledger -- show
npm run ledger -- earn seller 5 "reviewed Base revenue" payments
npm run freelance -- list
# Inspect next actions and overdue delivery work without changing job state
npm run freelance -- next
# Replace the complete deliverable reference list; changed refs require fresh review
npm run freelance -- artifacts <job-id> --write-mode --confirm artifact:report-v2 artifact:readme-v2
# Explicitly clear the list before delivery, if needed
npm run freelance -- artifacts <job-id> --write-mode --confirm --clear
# After manually confirming a payment, reconcile before closing a paid job
npm run freelance -- reconcile <job-id> <public-payment-ref>
npm run freelance -- transition <job-id> closed
npm run security -- list
npm run labs -- list
npm run desk -- list
npm run queue -- list
npm run report
npm run bazaar
```

The trader remains paper-only, and the growth queue refuses to claim an item
was posted without a configured external connector. External freelance
platforms, social destinations, bounty submissions, exchange orders, deposits,
withdrawals, bridging, lending, and yield-farming are not enabled by this
build.

## Deployment boundary

Production is Railway-only for the current `trust proxy 1` configuration. The
application depends on Railway's verified forwarded-header behavior for the
client-IP and HTTPS resource invariant; another host is not an equivalent
deployment until separately configured and verified. See
[`docs/DEPLOY.md`](docs/DEPLOY.md) and [`docs/HOLDCO-PLAN.md`](docs/HOLDCO-PLAN.md).

Never commit `.env`, seed phrases, private keys, API keys, or bearer tokens.
If historical filesystem access to a credential-bearing checkout cannot be
ruled out, rotate the CDP key and GitHub token in their dashboards.
