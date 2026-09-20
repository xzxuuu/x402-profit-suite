# Production deployment — Railway only

The public service is a Base-mainnet x402 seller. The current `trust proxy 1`
configuration depends on Railway's verified TLS/proxy ingress and forwarded
header behavior. Fly.io, Render, a direct VM, or another host must not be
presented as an equivalent deployment until its forwarded-header behavior is
separately configured and verified.

## Preconditions

- Node 22.x and the committed lockfile.
- A Railway persistent volume mounted at `/app/data`.
- `X402_ENV=production`.
- A valid public Base recipient in `X402_PAY_TO`.
- `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` supplied by Railway's secret
  store; never place them in the repository or image.
- `PUBLIC_BASE_URL=https://<railway-host>/api`.

Do not set `SOL_PAY_TO` as a way to enable public payments. Solana is disabled
on the public route catalog in this release; its read-only/testnet tooling is
separate. The hosted payment page also contains only the supported Base/EVM
wallet flow; the previous experimental Phantom flow remains out of the public
bundle.

## Volume migration

Before the first production migration, create a read-only backup/snapshot of
the Railway volume. Run the migration against a copy first and retain the
original JSON/JSONL files as evidence.

```bash
npm ci
npm run build
npm run db:migrate -- --source ./data --db ./data/holdco.sqlite
npm run db:check
```

The container startup path performs the same one-time migration: it uses the
existing `/app/data` legacy files when present, otherwise the image's validated
`/app/data-seed` copy. It refuses to start the production server if the
migration is incomplete or the journal is unbalanced. The migration records
source hashes and stores an immutable read-only archive; it does not rewrite
the source files.

Verify before deploy:

```bash
npm run verify
npm run build
```

The verification command is deterministic and does not call an RPC,
facilitator, model provider, social service, bounty service, or payment route.

## Railway environment

```text
X402_ENV=production
X402_PAY_TO=0x<40-hex Base recipient>
CDP_API_KEY_ID=<Railway secret>
CDP_API_KEY_SECRET=<Railway secret>
PUBLIC_BASE_URL=https://<railway-host>/api
PORT=8402
HOLDCO_DB_PATH=/app/data/holdco.sqlite
```

The Docker image is `node:22-bookworm-slim` because `better-sqlite3` is a
native dependency. The image build excludes `.env`, keys, local databases,
archives, and runtime logs through `.dockerignore`.

## Post-deploy checks

Run only read-only checks first:

```bash
curl -sS https://<railway-host>/health
curl -sS https://<railway-host>/pricing
curl -sS https://<railway-host>/stats
curl -i "https://<railway-host>/api/github-stats?repo=coinbase/x402"
```

The last request must remain HTTP 402 and advertise Base mainnet only. Confirm
the public prices and `/stats` totals match the pre-migration record. Confirm
`/ops` is not an admin surface; the operator console is a separate local
process, bound to `127.0.0.1:8403`, and is not deployed by the public server.

## Private operations

For owner-only browser access at `bh.dev`, follow `docs/PRIVATE-WORKSPACE.md`.
This uses the existing Railway service with a separate authenticated hostname;
the public API host still excludes `/ops`. Remote writes remain disabled.

Run the console from the Railway execution environment or a local copy of the
volume:

```bash
npm run ops                         # read-only
npm run ops -- --write-mode        # local approval mode only
npm run units -- list               # persisted unit status, read-only
npm run units -- set data paused --write-mode --confirm --reason "..."
npm run cycle -- --once
npm run proposals -- list
npm run proposals -- expire
npm run db:check
npm run reconcile -- base <base-transaction-hash>
```

`cycle` stops at `pending_approval`. There is no scheduled external-write or
financial loop. Approvals require the exact proposal hash, expiry checks, and
idempotency keys. Markets remains paper-only research. Treasury is archived;
its existing quote route is read-only compatibility only. External freelance,
social, and bounty connectors remain disabled.

The Revenue Pipeline is a deterministic local-evidence scan for Crypto
Intelligence and Authorized Security. Its 09:00 Europe/Amsterdam in-process
timer is default-off. Deploy and verify the read-only `/admin/#crypto` and
`/admin/#security` views before setting `REVENUE_PIPELINE_SCHEDULE_ENABLED=1`;
keep the Railway app at one replica while SQLite provides the daily key and
lock. See [REVENUE-PIPELINE.md](./REVENUE-PIPELINE.md). Enabling this flag does
not enable external writes, bounty submissions, publishing, spending, signing,
trading, or deposits.

## Rollout gates

1. Back up the volume read-only.
2. Migrate a copy and compare equity, seller earnings, unit totals, trading P&L,
   meter totals, and route outcomes with the legacy summary.
3. Confirm source hashes and the retained archive.
4. Deploy with the Revenue Pipeline timer disabled.
5. Recheck `/health`, `/pricing`, `/stats`, and the existing Base 402 flow.
6. Verify the Cloudflare-protected `/admin/#crypto` and `/admin/#security` views
   and their read-only pipeline projections; confirm no balances, meters,
   routes, or prices changed.
7. Enable the daily local-artifact scan only after those checks pass; confirm
   the service remains a single replica and inspect the first run record.
8. Observe accounting and failed-write metrics. Enable any future external
   connector separately, with an exact destination
   allowlist and a manual approval test.

No market order, yield deposit, bridge, withdrawal, wallet signing, or Solana
mainnet action is part of this rollout.
