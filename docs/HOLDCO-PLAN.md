# Being Human ⊙ — operating architecture

For the authoritative current portfolio scope, see
[`PORTFOLIO-FOCUS.md`](PORTFOLIO-FOCUS.md). The current priorities are Crypto
Intelligence and Authorized Security; Payments and Kernel are shared
infrastructure, Markets is paper-only research, and Freelance, Growth, Labs,
and Treasury are archived for possible later review. The archive is
documentary/strategic: historical records and compatibility code are preserved.

This document is the implementation boundary for the modular operating
system. It also records compatibility behavior from earlier portfolio phases;
older unit descriptions and rollout notes below must be read subject to the
current focus document. They do not independently reactivate an archived
priority.

The shared loop is:

`read → score → propose → human approval → narrowly execute → record evidence`

Agents and connectors stop at the boundary that their policy permits. They do
not receive implicit network, filesystem, wallet, or publishing authority.

## Kernel

`src/kernel/` is the shared transactional layer. It uses pinned
`better-sqlite3` on Node 22, `data/holdco.sqlite`, foreign keys, WAL,
`synchronous=FULL`, a bounded busy timeout, `BEGIN IMMEDIATE`, and a process
job lock. Schema migrations are numbered and append-only.

The schema contains:

- unit manifests and policy versions;
- proposals, exact-hash approvals, append-only events, and idempotency keys;
- double-entry journal transactions and lines with integer micro-USDC/USD;
- spends, earns, paper trades, asset lots, and paper positions;
- meter events, product catalog rows, artifacts, source snapshots, and model
  telemetry;
- append-only quarterly unit reviews with theses, milestones, captured evidence,
  advisory decisions, next-review dates, and immutable milestone outcomes;
- freelance jobs, authorized security targets, migration runs/records, and job
  locks.

The compatibility functions `loadLedger`, `summary`, `recordSpend`,
`recordEarn`, `recordCall`, and `meterSummary` remain available. Existing
decimal callers are validated at the boundary and converted to integer
micro-units. New kernel APIs use integer atomic units or typed money fields.

`npm run db:migrate -- --source ./data` validates and imports the legacy
ledger, meter, queue, experiment, contest, lab, recon, scan, and report
metadata. It records source hashes, stable source IDs and row numbers, checks
balanced accounting and summary equivalence, indexes existing reports without
rewriting them, and keeps the source files in a read-only archive. A fresh or
empty volume receives a balanced $100 opening journal in the same transaction.
Production refuses to start until this migration is complete.

## Unit map and policy

The table below is an architecture and policy inventory, not a declaration
that every listed unit is an active portfolio priority. Current strategic
status is shown separately from runtime lifecycle state, which this document
update does not change.

| Unit | Mandate | Boundary | Portfolio status |
| --- | --- | --- | --- |
| `kernel` | Truth, policy, accounting, evidence, locks | Never killed; no external writes | Shared infrastructure |
| `payments` | Existing Base x402 seller and reconciliation | Base only; duplicate-safe settlement records | Shared infrastructure |
| `data` | Versioned source-backed products and reports | Allowlisted reads and local artifacts | Active when focused on crypto intelligence/security |
| `freelance` | Reviewed delivery workflow | External platforms remain manual | Archived |
| `growth` | Drafts, attribution, approval queue | No post/reply without a configured narrow connector and approval | Archived |
| `security` | Authorized defensive/bounty work | Exact authorization, scope, methods, rate, expiry, disclosure channel | Active priority |
| `markets` | Market observations and paper positions | No wallet, live order, leverage, or borrowing | Paper-only research |
| `treasury` | Reserve coverage and read-only rate quotes | No deposit, withdrawal, bridge, lending, or rebalance | Archived |
| `labs` | Time-boxed experiments and kill criteria | Default graduation gate is 20 paid calls in 14 days | Archived |

`PORTFOLIO-FOCUS.md` is authoritative where later architecture details below
describe broader historical capabilities. `ARCHIVE-INDEX.md` identifies the
preserved concept documents for deferred work.

The public API remains the existing Base routes and prices. No public paid
route, payment rail, or pricing change is introduced by the kernel.

## Control plane

The public `bh.dev` root is a single-screen Being Human splash page with owner
sign-in; detailed operating information lives in the private workspace. The
branded `/login` page hands the sole owner to the private
`/admin/` frontend, which extends read access remotely through Cloudflare Access
with origin JWT verification. It remains read-only and shares the existing
Railway database. See `docs/PRIVATE-WORKSPACE.md`.

`npm run ops` starts a separate local console on `127.0.0.1:8403`, read-only by
default. `npm run ops -- --write-mode` enables local approval mutations. The
console uses a per-process in-memory session cookie, same-origin POST checks,
proposal hashes, expiry validation, and idempotency keys. The public Express
server does not expose the console or its mutation endpoints.

The console and `npm run audit` expose a bounded, newest-first lifecycle
timeline. Its projection omits payloads, evidence references, idempotency keys,
and event identifiers so routine review does not unnecessarily spread internal
details. The append-only source events remain unchanged in SQLite.

The current admin opens to Overview, Crypto Intelligence, and Authorized
Security, with previous Portfolio, Revenue, Work, Activity, Evidence, and System
views retained under Archive for historical review.
Portfolio adds a read-only management-accounting layer: cash books remain
separate by currency, configured unit budgets are shown as planning ceilings,
recorded revenue concentration is calculated per currency, and deterministic
unit scorecards translate bounded proof points into maintain, compound,
validate, explore, or hold prompts. These prompts do not change unit state or
authorize capital deployment. Quarterly owner reviews record the current unit
thesis, next milestone, rationale, captured proof points, and one advisory
decision: continue, increase attention, harvest, pause candidate, or close
candidate. Reviews are append-only, duplicate-safe by unit and quarter, and
audited; even a pause or close candidate does not mutate lifecycle state. A
milestone may later receive one immutable achieved, missed, or superseded
outcome. Achieved outcomes require at least one bounded evidence reference;
outcomes are audited and remain unable to change budgets or lifecycle state.
The read-only governance-debt queue counts historical overdue open milestones,
reviews due after achieved outcomes, missed or superseded follow-ups, and units
never reviewed. Its bounded workspace projection omits review identifiers,
theses, rationales, outcome notes, and evidence references. The overview is a
dedicated display DTO rather than a bundle of raw repository records. It
includes only the fields rendered by the workspace and
an operating-boundary projection for access, local writes, public payments, and
financial execution. Job scopes, titles, acceptance criteria, amounts in the
next-action queue, artifact paths and metadata, security targets, asset state,
locks, and policy internals stay outside this response. The Portfolio section
does expose configured unit budget envelopes and aggregate utilization to the
owner, explicitly labeled as planning data rather than spend authority. Catalog
metadata is synchronized once at process startup, so private GET handlers do
not create or update control-plane records.

Portfolio also reports owner-entered operating minutes by unit for the latest
30 calendar days. The local `effort` command records dated minutes and one of
six broad categories in an append-only log, with an owner-wide daily cap and
idempotency. An erroneous entry can be voided by appending a linked audit row;
history is retained. These totals have no hourly valuation, labor-cost,
productivity, or completeness claim. The remote Portfolio projection contains
only per-unit minutes and entry counts, not entry IDs or categories. Local
entries and the Railway database are separate; logging locally does not sync
hours to bh.dev.

The Portfolio decision desk adds one advisory brief per unit. It compares
current bounded proof-point counts with the snapshot captured at the latest
owner review, shows recorded USDC spend against the planning envelope, carries
the latest milestone and outcome, and separates evidence for, cautions, and
missing evidence. A net count change is not a revenue-growth or causation
claim; a payment record is not a customer or profit count. Prompts are
continue, investigate, harvest (only after an owner harvest choice and recorded
earnings), or consider pausing. The brief never mutates unit status, budgets,
reviews, or financial execution. Owners inspect it remotely or with the
read-only `portfolio brief` CLI and record their actual quarterly decision
through the existing local `review --write-mode --confirm` workflow.

The bounded autonomy pilot is an owner-triggered one-shot local command. It
consumes decision briefs for the focused `data` and `security` units and writes
a local crypto/security assessment. Every run stores an input hash,
deterministic verdict, outcome, a bounded paper-spot shadow observation, and an
audit event. A repeated daily idempotency key returns the same result; `--key`
permits an explicit distinct run. It does not create a website-update preview
or a yield quote/shadow decision. The paper-spot observation cannot sign,
trade, deposit, publish, or be counted as revenue. External and financial
proposal policy remains unchanged; neither the remote admin nor the public
server can initiate a run.

Commands:

```text
npm run db:migrate -- --source ./data
npm run db:check
npm run ops
npm run ops -- --write-mode
npm run units -- list
npm run units -- set data paused --write-mode --confirm --reason "..."
npm run cycle -- --once # defaults to data,security
npm run proposals -- list
npm run proposals -- approve <id> --reason "..."
npm run proposals -- reject <id> --reason "..."
npm run proposals -- execute <id>
npm run proposals -- expire
npm run notes
npm run portfolio -- list
npm run portfolio -- debt
npm run portfolio -- brief [unit]
npm run autonomy -- once [--key unique-key]
npm run autonomy -- list
npm run portfolio -- review payments increase_attention --period 2026-Q3 --thesis "..." --milestone "..." --rationale "..." --next-review 2026-12-15 --write-mode --confirm
npm run portfolio -- outcome <review-id> achieved --note "..." --evidence artifact:receipt-rollup-v1 --write-mode --confirm
npm run audit -- list 20
npm run evidence -- list 20
npm run reconcile -- base <verified-base-transaction-hash>
```

`cycle` is one-shot and proposal-only. It acquires a job lock, reads bounded
local/allowlisted data, stores a hashed snapshot, optionally calls the
configured provider-neutral model, and stops at `pending_approval`. Financial
actions are rejected by policy even if a caller attempts to create one.
Execution checks persisted unit status inside the execution-start transaction.
Paused or killed units cannot start already-approved proposals; a blocked
attempt preserves the approval for an explicit reactivation, subject to the
existing hash and expiry checks. In-progress execution is not cancelled.

## Revenue engine

Payments keeps Base x402 v2 and the current product prices. A product catalog,
meter funnel metrics, sanitized receipts, and exact settlement reconciliation
sit beside the public compatibility endpoints. Settlement requires Base
network, exact USDC, positive amount at or below the fixed $0.10 smoke cap,
configured recipient, verified transaction status, and a unique transaction
reference.

The private workspace derives one performance card per catalog product. It
excludes unknown and method-mismatched probe routes, preserves legacy
zero-valued successful events using the catalog price, and totals metered value
with integer micro-USDC. Completed responses and metered value remain
operational evidence rather than proof of independent settlement or earnings.

Data services remain the source primitives. Reviewed artifacts carry schema
version, sources, retrieval time, freshness, disclaimer, content hash,
deterministic fixture reference, and delivery format. Existing API response
shapes are not changed.

Routine workspace review uses a minimized artifact projection: unit, kind,
schema version, retention, recorded time, and content hash. Artifact paths,
arbitrary metadata, internal IDs, and contents remain outside the overview.
The stored hash is recorded identity, not a live revalidation of file bytes.

Freelance jobs use:

`lead → qualified → proposal → accepted → in_progress → review → delivered → paid → closed`

Jobs keep scope, acceptance criteria, amount/currency in integer units, due
date, artifacts, payment reference, review state, and reconciliation state.
Changing artifact references or returning from review to work resets human
review to pending. Delivery requires approval of the current references, and
delivered, paid, or closed jobs cannot replace those references. Each review
round has its own append-only audit event; unchanged retries add no event.
References alone do not verify file bytes or prove payment settlement.
The local `freelance artifacts <id> --write-mode --confirm <ref>...` command
replaces the entire reference list at the job's current state. `--clear` explicitly
empties it. Changed references reset review; identical retries do not add audit
events. Delivered, paid, and closed jobs cannot change references. The command
does not read, upload, or send files, and its output includes counts rather than
artifact contents. Reference changes and their audit event are transactional.
`freelance next` lists suggested operator actions without transitioning jobs.
Overdue accepted, in-progress, and review jobs come first; a delivery deadline
does not imply overdue payment. Closed jobs are omitted. Job amounts remain
separate from earnings, and suggestions never authorize external communication.
Paid jobs must reconcile before closing. Reconciled payment references are
immutable, and receipt reuse checks match the exact ledger job identity, amount,
source, unit, and currency. Repeated reconciliation of the same paid job is a
no-op. Abandoned unpaid jobs can still close without creating earnings.

## Archived Growth and current Security

Growth campaign work is archived. New draft creation and approval are blocked
while the unit is archived; its queue remains readable. Reconsidering a social
connector requires explicit unit reactivation and a separate connector review.

Security target intake requires program/owner identity, exact in-scope and
out-of-scope rules, allowed methods, rate limit, disclosure channel,
authorization evidence, and expiry. The system rejects expired, paused,
out-of-scope, or unauthorized methods before any future connector can act.
Models may classify and draft defensive evidence; they may not select targets,
run exploits, submit reports, or publish findings.

## Bounded paper research and archived units

Markets remains a crypto-research support lane with observations, paper fills,
paper positions, and paper P&L only. Token-launch, pump.fun, Robinhood-chain,
and cross-venue data are read-only inputs. Treasury and Labs are archived. The
existing Treasury quote is a read-only compatibility route only; it does not
deposit, lend, or earn yield. RHC remains a testnet scaffold. There is no live
trading, yield farming, leverage, bridging, withdrawal, or automatic rebalance
path.

`npm run pons -- scan` adds a separate, bounded read-only mainnet discovery
adapter for one Pons V2 factory. Optional `--record` saves a source snapshot.
It respects paused/killed markets status, records deployment uncertainty, and
cannot sign or trade. It does not change the existing RHC testnet scaffold or
the public Base-only payment surface. See `docs/PONS-MONITOR.md`.

Historic Labs records remain inspectable. Creating, checking, or changing an
experiment requires explicit audited reactivation of the Labs unit.

## Operational boundary and rollout

Production is Railway-only because the public server uses `trust proxy 1` and
depends on Railway's verified forwarded-header behavior. A different host is
not equivalent until separately configured and verified.

This historical rollout sequence is superseded by
[`PORTFOLIO-FOCUS.md`](PORTFOLIO-FOCUS.md). Any future release still requires a
read-only Railway volume backup, verification of `/health`, `/pricing`, `/stats`,
and the existing Base 402 flow, and separate authorization for any new
external or financial capability.

The remaining accepted SSRF residual is DNS resolve/fetch TOCTOU. Literal
ambiguity, private ranges, redirects, and batch deadlines remain enforced.
