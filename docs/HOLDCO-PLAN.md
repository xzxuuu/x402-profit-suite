# Being Human Holdings ⊙ — per-package sub-plans

Source-of-truth for scope. Kernel first; units plug in. Code map: kernel lives in
`src/` today (`ledger.ts`, `meter.ts`, `identity.ts`, `paywall.ts`, `config.ts`);
each package dir owns its mandate, metrics, and interface docs. Physical
`packages/` migration happens when a unit outgrows one file.

## packages/kernel (build FIRST)
- Mandate: shared truth + guardrails every unit inherits. No revenue, all leverage.
- Milestones: (1) sub-ledgers per unit in `ledger.ts` (backward-compatible, default
  unit `holdco`); (2) `meter.ts` append-only JSONL per paid call + `/stats` totals;
  (3) risk governor: unit spend caps + global halts surfaced in one `riskStatus()`.
- Metrics: verify green, zero unlogged spends, halt latency < 1 call.
- Kill: never killed; simplified only.
- Deps: none. Everyone deps on kernel.

## packages/payments
- Mandate: x402 seller network. 6 Base-mainnet endpoints live → Solana dual-network → RHC testnet.
- Milestones: metering on all routes → Solana payTo + `@x402/svm` → paywall Solana branch → RHC 46630 scaffold (USDG constants, thirdweb/Dexter facilitator).
- Metrics: paid calls/week/route, fail rate, unique payers.
- Kill per route: < 2 paid calls in 30 days → deprecate (keep code, drop from pricing).
- Needs: Solana payTo address (user), RHC testnet faucet (free).

## packages/data
- Mandate: productize outputs (signal packs, arb scans, audit reports) into subscribable feeds.
- Milestones: dataset schemas + sample bundles in `examples/` → weekly flagship report flow → subscription pricing (weekly $80 tier live in GIGS.md).
- Metrics: recurring data revenue, report open/repeat rate.
- Kill: a feed with zero buyers after 4 issues → archive.

## packages/freelance
- Mandate: gig delivery dogfooding payments+data. GIGS.md + PITCH.md are the storefront.
- Milestones: 2 posted gigs → first delivery → review → repeat rate.
- Metrics: $/week, turnaround time, reviews.
- Kill: no first client in 21 days → pause outreach, keep assets warm.
- Needs: user accounts (Upwork/Fiverr/X) — only user-gated item.

## packages/markets
- Mandate: momentum core + memecoin desk (separate sleeve). Paper → live only on proof.
- Milestones: spiral sizing routed everywhere → memecoin filters (liquidity ≥$35k, volume ≥10× size) enforced in code → defined experiments only (≤2x majors, written thesis).
- Metrics: sleeve P&L risk-adjusted, max drawdown, halt compliance.
- Rails: memecoin desk ≤10% of Markets sleeve; sleeve −30% → desk dissolved to paper.
- Kill: core halted twice in a month → back to paper a month.

## packages/treasury
- Mandate: capital preservation + tranche releases. Yield is habit, not engine.
- Milestones: sub-ledger + reserve-coverage metric → Aave v3 Base pilot scaffolding (funding gated on Tranche 1: $500 external revenue) →anti-exotic rule (high-rep venues only).
- Metrics: weeks-of-burn coverage, yield logged separately from operating P&L.
- Kill: any venue depeg/exploit rumor → withdraw to cold USDC immediately, review.

## packages/bounties
- Mandate: scoped audit contests + recon; findings harden kernel.
- Milestones: contest pipeline (one at a time, time-boxed) → recon worker (`bounty.ts` + watch) → disclosure log.
- Metrics: valid submissions/quarter, $/hour realized.
- Kill: two scoreless contests → 1-quarter pause.

## packages/growth
- Mandate: approval-queue marketing. 2026 X rules: originals auto-OK, replies need approval.
- Milestones: landing/explorer on bh.dev → x402scan + x402data registration → campaign attribution via meter (`ref` param) → launch loops.
- Metrics: paid-call attribution per campaign, follower→call conversion.
- Kill: campaign with zero attributed calls after 2 weeks → cut.

## packages/labs
- Mandate: 2-week paper incubation for new service ideas. Graduate at 20 paid calls; die otherwise.
- Metrics: graduation rate, time-to-kill (fast kills are wins).
- Kill: the unit itself never dies; its experiments do — that is the job.

## Build order (agreed)
kernel → payments+data (Solana) → growth (landing) → treasury pilot scaffold → bounties pipeline → markets desk + RHC testnet → labs loop live.
