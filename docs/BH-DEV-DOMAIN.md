# bh.dev custom domain (Cloudflare → Railway)

Goal: `api.bh.dev` → Railway service `x402-profit-suite`.

## In Cloudflare (bh.dev zone)
1. DNS → record: Type `CNAME`, Name `api`, Target
   `x402-profit-suite-production.up.railway.app`, Proxy OFF (grey cloud, DNS-only).
   Railway cannot validate ownership or issue certs through the orange proxy.
2. SSL/TLS mode: Full (Strict).
3. Apex: Railway free plan allows ONE custom domain per service, so `bh.dev`
   cannot attach as a second domain. Options: (a) upgrade Railway, or (b) free
   Cloudflare Redirect Rule: `bh.dev/*` → `https://api.bh.dev/:splat` (301).
   Landing lives at `/` so api host serves it fine.

## In Railway (project beff227e-1237-493c-a074-14f3cbda0d1f)
Service `x402-profit-suite` → custom domain `api.bh.dev` attached via CLI.
Verify:
```bash
curl -s https://api.bh.dev/health
curl -s https://api.bh.dev/identity
```
