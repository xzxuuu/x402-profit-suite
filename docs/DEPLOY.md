# Deploy checklist — Railway HTTPS required for x402 + Bazaar indexing

## 0. Prereqs (you)
- CDP keys in env: `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` (portal.cdp.coinbase.com)
- `X402_PAY_TO=0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76` (public recipient)
- `SOL_PAY_TO=<base58 Solana receiving address>` when Solana payments are enabled
- Current production host: **Railway only**. The application uses `trust proxy 1`
  because Railway is the verified TLS/proxy ingress; forwarded-header behavior
  on Fly.io, Render, or another host is not an equivalent deployment and must
  be separately configured and verified before use.

## 1. Build locally first
```bash
npm run build && PORT=8402 node dist/server.js
curl -s http://localhost:8402/health
```

## 2. Deploy env vars (set on host, never commit)
```
X402_ENV=production
X402_PAY_TO=0xF51dA7C3BCA830477Dc780F5917f4EB7d3B0dc76
SOL_PAY_TO=<base58 Solana receiving address>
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
- Start `X402_ENV=development` (Base Sepolia + Solana devnet) → run the guarded
  buyer dry run and testnet payment → then `production` (Base + Solana mainnets)
- Confirm each receiving address can get USDC on its selected network (Base
  mainnet ≠ Base Sepolia; Solana mainnet ≠ devnet)
- Confirm the seller Solana USDC associated token account already exists on the
  selected cluster. The buyer performs a read-only preflight and never creates
  the seller account or charges the buyer rent for it.
- Ledger logs every earn: `npm run ledger -- earn seller <amt> "<note>"`
