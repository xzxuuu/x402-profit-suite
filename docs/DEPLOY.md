# Deploy checklist — public HTTPS required for x402 + Bazaar indexing

## 0. Prereqs (you)
- CDP keys in env: `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` (portal.cdp.coinbase.com)
- `X402_PAY_TO=0xA218717a2f78E06f3f452377779f08E834b159dA` (already set locally)
- Pick host: Railway / Fly.io / Render (any with public HTTPS + env vars)

## 1. Build locally first
```bash
npm run build && PORT=8402 node dist/server.js
curl -s http://localhost:8402/health
```

## 2. Deploy env vars (set on host, never commit)
```
X402_ENV=production
X402_PAY_TO=0xA218717a2f78E06f3f452377779f08E834b159dA
CDP_API_KEY_ID=...  CDP_API_KEY_SECRET=...
PUBLIC_BASE_URL=https://<your-host>/api
PORT=8402 (or host default)
```

## 3. Confirm paid + discovery
```bash
curl -i "$PUBLIC_BASE_URL/summarize?url=https://example.com"  # want 402
npm run bazaar   # regenerates bazaar.json with real URLs
# check: x402-bazaar.com, x402scan.com, Agentic.Market (CDP auto-indexes; allow hours)
# list: Agent Bazaar / proxy402 with bazaar.json endpoints
```

## 4. Flip live
- Start `X402_ENV=development` (Base Sepolia) → test payment → then `production` (Base mainnet)
- Confirm receiving address can get USDC on that network (Base mainnet ≠ testnet wallet)
- Ledger logs every earn: `npm run ledger -- earn seller <amt> "<note>"`
