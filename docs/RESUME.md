# Status — Being Human Holdings ⊙ (updated 2026-09-12)

## Money
- Equity **$100.01** (earned $0.09 seller revenue, 4 paid self-tests; trading -$0.08 paper)
- Units: holdco 0.07 / payments 0.02 · No spends · No open trades (FLAT) · No open claims

## Live assets
- Canonical: https://api.bh.dev (cert VALID, dual-network Base+Solana, custom domain verified)
- Fallback: https://x402-profit-suite-production.up.railway.app (Railway authed itsdankk@gmail.com)
- Data persists on Railway volume `/app/data` (seeded from repo on first boot)
- Repo: https://github.com/xzxuuu/x402-profit-suite (PRIVATE, main pushed)
- Payout rails:
  - EVM (Base + Robinhood chain): 0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76 (Railway vars + .env)
  - Solana: 78DD2mt9eYtsPBqGMLjWdY9vb8948isG5uBHe7Y5Tcu
  - Bitcoin (treasury reference, no x402): bc1q8tumh5tf3ndhya5lhnfq76hjke8ydj8ffxd4fx
- Revenue so far: $0.09 USDC (4 self-test sales), equity $100.01

## Hardening (this wave)
- SSRF guard on summarize (private ranges + metadata IP blocked per hop)
- Rate limits: 180/min global, 60/min on /api/*
- verify.ts: 12 best-effort checks (ledger, guards, SSRF, meter, risk, live APIs, treasury); run with `npm run verify:live`

## Blocked (needs user, in order)
1. Coinbase 2FA fix → CDP keys → real 402s (2 cmds + redeploy)
2. Post gigs (docs/GIGS.md) + launch thread (docs/LAUNCH-THREAD.md) — your accounts
3. Optional: X, TaskBounty signup, Railway→GitHub auto-deploy

## Background cycle on resume
`npm run watch -- --once` (TaskBounty), signal-pack check, `npm run verify:live`
