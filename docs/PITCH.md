# Freelance pitch pack — send today, deliver with this repo

Samples (attach to every pitch):
- `examples/github-coinbase-x402.json` — repo audit output
- `examples/signal-pack.json` — crypto momentum pack output
- `examples/summarize-example.json` — URL summarizer output

## Gig 1: Repo audit ($50, 2hr turnaround)
Title: "I will audit any GitHub repo: health, risks, README gaps in 2 hours"
Deliverable: run `GET /api/github-stats?repo=owner/name` + 1-page findings memo.
Pitch: "Same-day repo audit with stars/forks/issues/activity + 3 fixes. $50. Sample attached."

## Gig 2: Weekly signal pack ($80/wk or $25 one-off)
Title: "Weekly crypto momentum pack: prices + 24h signals, no hype"
Deliverable: `GET /api/signal-pack?assets=...` + 5-bullet read.
Pitch: "Paper signals only, sources cited, CSV included. One-off $25, weekly $80."

## Gig 3: Research summaries ($30 per 10 URLs)
Title: "I will summarize 10 URLs into key points today"
Deliverable: batch `GET /api/summarize?url=` + combined brief.
Pitch: "10 links in, 1 brief out, same day. $30."

## Delivery workflow (all ledger-guarded)
1. Buyer pays (or 50% upfront) → `npm run ledger -- earn freelance <amt> "<gig>"`
2. Produce: `npm run dev`, curl the 3 endpoints, write 1-page memo
3. Send memo + raw JSON. Ask for review + repeat order.

## Where to post (full autonomy granted)
Upwork / Fiverr / Contra / X / relevant Discords. 5 pitches/day minimum.
Track in ledger note field: client, gig, amount.
