# x402 Profit Suite ($100 → profit, 1 week)

Repo: https://github.com/xzxuuu/x402-profit-suite ·
Live demo: https://x402-profit-suite-production.up.railway.app

Balanced portfolio: **x402 seller services + buyer agent + bounty hunter + rule-bound trader**, all guarded by a **ledger**.

## Quickstart (5 min, development only)

```bash
npm install
cp .env.example .env
npm run verify      # offline typecheck, security tests, frontend and bundle checks
npm run build       # local wallet bundles + application build
npm run verify:live # optional best-effort read-only API/RPC checks
npm run dev         # http://localhost:8402/health /pricing /ledger
```

With `X402_ENV=development`, leaving the seller CDP keys unset starts the
development-only free-mode routes. Production refuses to boot unless the
seller credentials and a valid EVM recipient are present; it can never fall
back to free mode.

Development free-mode endpoints (no payment until seller keys are set):
- `GET /api/summarize?url=https://example.com`
- `GET /api/github-stats?repo=coinbase/x402`
- `GET /api/signal-pack?assets=bitcoin,ethereum`

## Arm real x402 payments

```bash
# in .env:
CDP_API_KEY_ID=...        # portal.cdp.coinbase.com
CDP_API_KEY_SECRET=...
X402_PAY_TO=0xYourBaseAddress
SOL_PAY_TO=YourSolanaAddress
X402_ENV=development       # Base Sepolia + Solana devnet; production is mainnet-only
npm run dev
curl -i "http://localhost:8402/api/summarize?url=https://example.com"  # expect 402
```

### Guarded buyer commands

Both buyer commands are dry-run by default. A dry run fetches and validates the
402 response and prints only public payment metadata; it never loads a private
key, creates a signer, signs, or retries with payment. Every payment is limited
in code to 100,000 atomic USDC units ($0.10), and that ceiling cannot be raised
by configuration or a command-line option.

```bash
# EVM: Base Sepolia dry run (no signing)
npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base-sepolia

# EVM: Base Sepolia spend
EVM_PRIVATE_KEY=0x... npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base-sepolia --spend

# Solana: devnet dry run (no signing)
npm run paysol -- https://api.example.com/api/summarize?url=https://example.com --network solana-devnet

# Solana: devnet spend
SOL_PAYER_KEY=... npm run paysol -- https://api.example.com/api/summarize?url=https://example.com --network solana-devnet --spend

# POST retry: the body is read locally and preserved by the official wrapper
npm run paytest -- https://api.example.com/api/summarize-batch --network base-sepolia --method POST --body-file ./fixtures/batch.json
```

`--network` is mandatory and must be one of `base`, `base-sepolia`, `solana`,
or `solana-devnet`; there is no implicit mainnet. Mainnet spending requires
both `--spend` and `--confirm-mainnet`:

```bash
EVM_PRIVATE_KEY=0x... npm run paytest -- https://api.example.com/api/summarize?url=https://example.com --network base --spend --confirm-mainnet
SOL_PAYER_KEY=... npm run paysol -- https://api.example.com/api/summarize?url=https://example.com --network solana --spend --confirm-mainnet
```

The buyer rejects wrong x402 versions, schemes, networks, assets, decimals,
recipients, resources, amounts, unsafe URLs, redirects, and an unprovisioned
seller Solana token account before signing. `EVM_PRIVATE_KEY` and
`SOL_PAYER_KEY` are local buyer credentials; do not commit them or place them
in browser assets. Mainnet smoke payments are a separate, explicit rollout
step and are not part of the normal verification command.

## Money ops

```bash
npm run ledger -- show
npm run ledger -- earn bounty 40 "tb_4f2a pagination"
npm run ledger -- earn seller 5 "summarize x20 calls"
npm run bounty             # triage checklist
npm run trader -- bitcoin long 5            # paper ticket (max 10% of $50 = $5)
npm run trader -- bitcoin long 5 --close 1.2
npm run bazaar             # writes bazaar.json (set PUBLIC_BASE_URL first)
```

## $100 buckets (configurable in .env)

- $15 ops / $35 x402 float / $50 trading bankroll
- Guards: max $5/tx, max $20/day, daily stop -15%, weekly stop -30% → halt

## Deploy → get discovered

1. Deploy on the supported Railway production ingress with `X402_ENV=production`, real `X402_PAY_TO`, `SOL_PAY_TO`, and `PUBLIC_BASE_URL=https://<host>/api`
2. `curl -i $PUBLIC_BASE_URL/summarize?url=...` → 402 confirms paid
3. CDP facilitator auto-indexes to Bazaar; confirm on x402-bazaar.com, x402scan.com, Agentic.Market
4. List on Agent Bazaar / proxy402 using `bazaar.json`

## Safety

- Paper trader by default. Live mode prints a manual ticket — no auto-orders.
- Never commit `.env`. Never share seed phrases; `X402_PAY_TO` is a public receiving address only.
