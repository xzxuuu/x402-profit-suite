# bh.dev custom domain (Cloudflare → Railway)

Goal: `api.bh.dev` → Railway service `x402-profit-suite`.

## In Cloudflare (bh.dev zone)
1. DNS → Add record: Type `CNAME`, Name `api`, Target
   `x402-profit-suite-production.up.railway.app`, Proxy ON (orange cloud).
2. SSL/TLS mode: Full (Strict). Railway provisions its own cert; Cloudflare edge cert covers clients.

## In Railway (project beff227e-1237-493c-a074-14f3cbda0d1f)
1. Service `x402-profit-suite` → Settings → Networking → Custom Domain → `api.bh.dev`.
2. Railway shows required DNS target — confirm it matches the CNAME above.
3. Wait for cert ACTIVE, then verify:
```bash
curl -s https://api.bh.dev/health
curl -s https://api.bh.dev/identity
```

## After DNS is live
- Set `PUBLIC_BASE_URL=https://api.bh.dev/api` (Railway vars + local `.env`)
- `npm run bazaar` → commit updated `bazaar.json`
- Optional apex: `bh.dev` → landing page; keep API on `api.` subdomain.
