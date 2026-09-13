# Claimable NOW — no deploy, no funding needed

Test setup: DONE. `npm run verify:live` covers the best-effort live checks. Server free-mode works on :8402 in development only.
with `X402_PAY_TO=0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76`.
Ledger equity $100 intact. Full log: `data/ledger.json`.

## 1. Frantic board (live, x402 payouts, gofrantic.com is source of truth)

Do NOT open a PR on frantic-board — claim + deliver at gofrantic.com.
Payout rail is named per-bounty; set payout address to `0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76`.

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
 -d '{"method":"base_usdc","address":"0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76"}'
# check board later: curl -s https://www.task-bounty.com/api/v1/tasks
# filter: typescript/python, min $25, must have tests
```

## 3. Testnet buyer checks (no real money by default)

```bash
# Start the app in development mode with seller configuration as needed:
X402_ENV=development   # Base Sepolia + Solana devnet
npm run dev
curl -i "http://localhost:8402/api/summarize?url=https://example.com"  # want 402
# Buyer dry run: validates the 402 without loading a payer key or signing:
npm run paytest -- http://localhost:8402/api/summarize?url=https://example.com --network base-sepolia
# Testnet spending is a separate explicit step and requires --spend plus a
# local EVM_PRIVATE_KEY or SOL_PAYER_KEY; the fixed ceiling is $0.10.
```

## 4. Freelance samples (generated free-mode, pitch today)

- `examples/github-coinbase-x402.json` — repo audit sample
- `examples/signal-pack.json` — alpha pack sample
Pitch: "$50 repo audit / $80 weekly signal pack, delivery in hours" — produce with
`GET /api/github-stats` + `/api/signal-pack`, log with `npm run ledger -- earn freelance <amt>`.

## Test evidence (2026-09-09)

- verify:live: ledger-equity, spend-guard, trade-guard, github-stats-live, signal-pack-live — best-effort pass/skip output
- server :8403 health free-mode payTo set; github-stats + signal-pack returned live JSON
- buyer dry-run: 2 URLs would-pay $0.05 each (capped, not spent)
- trader paper: long $5 BTC @ ~$78186, no pnl recorded
