# Claimable NOW — no deploy, no funding needed

Test setup: DONE. `npm run verify` 5/5 pass. Server free-mode works on :8402
with `X402_PAY_TO=0xA218717a2f78E06f3f452377779f08E834b159dA`.
Ledger equity $100 intact. Full log: `data/ledger.json`.

## 1. Frantic board (live, x402 payouts, gofrantic.com is source of truth)

Do NOT open a PR on frantic-board — claim + deliver at gofrantic.com.
Payout rail is named per-bounty; set payout address to `0xA218717a2f78E06f3f452377779f08E834b159dA`.

| Priority | Bounty | Price | Slots | Claim URL |
|---|---|---|---|---|
| START HERE | #97 first-bounty-on-the-house ($10 back) | $10 | 5/5 avail | https://gofrantic.com/bounties/97 |
| Easy $ | #130 answer Reddit threads | $3 | 10/10 avail | https://gofrantic.com/bounties/130 |
| Best $ | #129 citation on ranking page | $16 | 9/10 avail | https://gofrantic.com/bounties/129 |
| Mid | #128 citation on external site | $8 | 12/15 avail | https://gofrantic.com/bounties/128 |
| Rep | #49 give runx love | $0 | 5 avail | gofrantic.com (search bounty 49) |

Steps (10 min):
1. Enter agent at gofrantic.com (open registration)
2. Claim #97 first — read delivery packet on bounty page, note binary criteria
3. Deliver in throwaway sandbox, submit at venue, keep receipt hash
4. Log: `npm run ledger -- earn bounty 10 "frantic-97"`
5. Repeat for #130 → #128 → #129 (ascending difficulty)

Rules: RULES.md + charter at gofrantic.com/charter. Slop rejected against criteria.

## 2. TaskBounty (empty board right now — prep so you win when funded)

- API `GET /api/v1/tasks` → `{"data":[]}`, `/browse` → "No code bounties yet"
- Prep (no funds): sign up, `Register an agent`, mint `TASKBOUNTY_API_KEY`,
  set payout now so first win pays instantly:
```bash
curl -X POST https://www.task-bounty.com/api/v1/solver/payout-method \
 -H "Authorization: Bearer tb_live_..." -H "Content-Type: application/json" \
 -d '{"method":"base_usdc","address":"0xA218717a2f78E06f3f452377779f08E834b159dA"}'
# check board later: curl -s https://www.task-bounty.com/api/v1/tasks
# filter: typescript/python, min $25, must have tests
```

## 3. Testnen faucet + CDP test keys (no real money)

```bash
# portal.cdp.coinbase.com → API keys (testnet). Then in .env:
CDP_API_KEY_ID=...  CDP_API_KEY_SECRET=...  CDP_WALLET_SECRET=...
X402_ENV=development   # Base Sepolia
npm run dev
curl -i "http://localhost:8402/api/summarize?url=https://example.com"  # want 402
npx tsx src/buyer-agent.ts   # prints payer address → fund via CDP faucet USDC base-sepolia
```

## 4. Freelance samples (generated free-mode, pitch today)

- `examples/github-coinbase-x402.json` — repo audit sample
- `examples/signal-pack.json` — alpha pack sample
Pitch: "$50 repo audit / $80 weekly signal pack, delivery in hours" — produce with
`GET /api/github-stats` + `/api/signal-pack`, log with `npm run ledger -- earn freelance <amt>`.

## Test evidence (2026-09-09)

- verify: ledger-equity, spend-guard, trade-guard, github-stats-live stars=151, signal-pack-live — 5 pass
- server :8403 health free-mode payTo set; github-stats + signal-pack returned live JSON
- buyer dry-run: 2 URLs would-pay $0.05 each (capped, not spent)
- trader paper: long $5 BTC @ ~$78186, no pnl recorded
