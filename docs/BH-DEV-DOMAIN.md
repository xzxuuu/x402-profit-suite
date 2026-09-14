# bh.dev custom domain (Cloudflare → Railway)

`bh.dev` is the sole production custom domain for the Railway service
`x402-profit-suite`. Cloudflare proxies the apex record to Railway with Full
(Strict) TLS. `api.bh.dev` is retired.

Public paths:

- `/` — company and portfolio site
- `/login` — branded handoff to owner authentication
- `/api/*` — existing Base x402 products
- `/health`, `/pricing`, `/stats`, `/paywall.js` — existing public support paths

Private paths:

- `/admin*` — owner operating-room assets
- `/workspace-api*` — owner read-only workspace data

Cloudflare Access applies the exact owner-email policy to both private path
prefixes. Railway independently validates the shared application assertion and
rejects remote mutation methods. Keep the two paths in one Access application
so they share the audience configured in `OPS_ACCESS_AUDIENCE`.

Read-only verification:

```bash
curl -s https://bh.dev/health
curl -s https://bh.dev/pricing
curl -s https://bh.dev/stats
curl -I https://bh.dev/
curl -I https://bh.dev/admin/
```
