# Trader doctrine — Being Human ⊙ (research-backed, 2026-09-11)

## Verdicts from research (sources in code comments / chat log)

1. **DEX-DEX atomic arb: DO NOT EXECUTE.** Industry: 139M trades → $95.8M = $0.69/trade avg,
   Base margin 0.27% on committed capital (Bitquery 2026). Live Base operator: 60k+ scans, zero
   executions — spreads internalized by Aerodrome, sell-leg impact kills paper spreads.
   ethereum.org: searchers surrender 90%+ to validators. Our $100 has no latency/capital edge.
   → We SELL the scan (`/api/arb-scan` $0.05), never trade it.
2. **Triangular / flash-loan arb: PAPER ONLY.** Needs contract + private mempool + simulator.
   No $100 path. Scanner doubles as product.
3. **CEX-DEX majors: conditional.** Only during volatility dislocations, $5 size, still pennies.
   Allowed post-CDP with manual ticket + ledger caps. Not a core engine.
4. **Memecoins: lottery with a system or skip.** Base data: 70–85% of trades lose/breakeven;
   pros win 15–25% with: ≤1% sizing, 10× volume rule, 2–5% slippage, -30–50% stops,
   24h time-exit, segregated bankroll that may go to zero (RAVE −90% rug, Apr 2026).
   Our rule: memecoin bankroll ≤$15 of the $50 trading sleeve, $1–2/position, majors-only
   until a scanner edge proves out on paper. No aping without passing the arb-scan filters
   (liquidity ≥$35k, volume ≥10× size, honeypot/rug checks).
5. **Core engine stays:** BTC/ETH momentum + spiral sizing (`spiralSize`, k=0.1),
   daily −15% / weekly −30% halts. Paper −$0.08 so far. Let the token decide itself ⊙.

## Bug bounties: high value, heavy tail — 20% time, not week-1 cash
- Immunefi: $140M+ all-time, avg ~$4.4–7.1k/report, BUT top-5 ≈ half of Q1'26 ($7.87M);
  403 paid of 83–92k registered per quarter (~0.5%). PoC + KYC required.
- Realistic entry: CodeHawks First Flights / HackenProof $2–3k DualDefense (beginner),
  AI-assisted audit stack (Slither + Foundry + agent triage via `npm run bounty`).
- Rule: one scoped contest at a time, time-boxed; never chase $500–1,250 fresh-repo
  "bounties" (scam template, documented in OUTREACH.md).
