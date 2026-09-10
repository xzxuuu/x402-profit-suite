# x402 Profit Suite ($100 → profit, 1 week)

Repo: https://github.com/xzxuuu/x402-profit-suite ·
Live demo: https://x402-profit-suite-production.up.railway.app

Balanced portfolio: **x402 seller services + buyer agent + bounty hunter + rule-bound trader**, all guarded by a **ledger**.

## Quickstart (5 min, no keys = free-mode)

```bash
npm install
cp .env.example .env
npm run verify      # ledger guards + live API checks (best-effort)
npm run dev         # http://localhost:8402/health /pricing /ledger
```

Free-mode endpoints (no payment until keys set):
- `GET /api/summarize?url=https://example.com`
- `GET /api/github-stats?repo=coinbase/x402`
- `GET /api/signal-pack?assets=bitcoin,ethereum`

## Arm real x402 payments

```bash
# in .env:
CDP_API_KEY_ID=...        # portal.cdp.coinbase.com
CDP_API_KEY_SECRET=...
X402_PAY_TO=0xYourBaseAddress
X402_ENV=development       # Base Sepolia test first; production = Base mainnet
npm run dev
curl -i "http://localhost:8402/api/summarize?url=https://example.com"  # expect 402
```

Buyer (needs `CDP_WALLET_SECRET` too):
```bash
npm run buyer              # dry-run discovery
npm run buyer -- --spend   # actually pay (capped by ledger)
```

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

1. Deploy with `X402_ENV=production`, real `X402_PAY_TO`, `PUBLIC_BASE_URL=https://<host>/api`
2. `curl -i $PUBLIC_BASE_URL/summarize?url=...` → 402 confirms paid
3. CDP facilitator auto-indexes to Bazaar; confirm on x402-bazaar.com, x402scan.com, Agentic.Market
4. List on Agent Bazaar / proxy402 using `bazaar.json`

## Safety

- Paper trader by default. Live mode prints a manual ticket — no auto-orders.
- Never commit `.env`. Never share seed phrases; `X402_PAY_TO` is a public receiving address only.
