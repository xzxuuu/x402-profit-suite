# Pons discovery monitor

The private `pons` command reads one bounded range of Robinhood Chain blocks.
It detects V2 launch events and can save a source snapshot. It does not quote,
simulate fills, sign, buy, sell, launch tokens, or claim rewards. No public
route or scheduled loop is installed.

```sh
npm run pons -- scan
npm run pons -- scan --from 62330000 --to 62330499
npm run pons -- scan --from 62330000 --to 62330499 --record
```

The explicit block numbers above illustrate syntax, not a recommended replay
range. Default: the latest 500 blocks ending 12 blocks behind the observed
head. A range must contain 1–500 blocks and end at least 12 blocks behind the
head. Twelve confirmations are a sampling delay, not an L1 finality guarantee.
Use the returned `nextFromBlock` for the next manually selected range, keeping
each range within the limit. There is no automatic cursor advancement or
background rescan. A long gap requires multiple explicit batches.

`--record` saves the complete batch through the existing SQLite source-snapshot
repository and returns its ID and SHA-256. Without it, the command prints the
batch without storing a snapshot. The CLI checks the persisted markets unit
before reading and again before recording. Its usual kernel initialization and
production migration checks still apply.

## Evidence and limits

- Fixed mainnet chain ID 4663, public RPC, and one V2 factory. No URL, factory,
  fingerprint, signing, spending, or credential options are exposed by the CLI.
- ABI taken from `contractsV2/src/v2/PonsV2LaunchFactory.sol` at source commit
  `f2e069c1bf26bde0760446ecce3cf2501cf50846` in the
  [official Pons repository](https://github.com/ponsdotdev/ponsfamily/tree/f2e069c1bf26bde0760446ecce3cf2501cf50846).
- The repository listed factory `0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e`.
  Public RPC returned runtime code there on 2026-09-14. Its observed SHA-256 is
  pinned in the adapter. A mismatch stops the batch.
- Explorer source verification was unavailable because its API returned an
  anti-bot challenge. The observed fingerprint is NOT proof that runtime code
  matches published source, that this is the only active factory, or that a
  contract is safe. Output explicitly says `observed-code-only`.
- The scan checks the requested chain, strict event shape, emitter, block range,
  canonical hashes for event blocks, and the range-end hash before and after.
  Duplicate events are collapsed; conflicting duplicates stop the batch.
- Maximum 100 raw events and 512 KiB per RPC response. Oversized batches fail
  rather than truncate. Each request has a 10-second timeout; a 45-second batch
  deadline is checked around every request, so an in-flight request can run up
  to its own timeout before deadline failure. Redirects and retries are off.
- RPC methods are restricted to chain ID, block number, code, block headers,
  and logs. Remote response bodies and errors are never included in diagnostics.
- `observedAt` is when the log response was received; `blockTime` is chain time.
  Historical block time is never represented as real-time detection latency.
- Native ETH and the documented WETH address are labeled supported quotes;
  other pairs remain visible with `quoteSupported: false`. That flag does not
  establish tradability, price, liquidity, token safety, or execution approval.
- All uint256 launch amounts remain decimal strings. No implied USD value is
  assigned to an unknown quote. Every launch has `executionStatus: disabled`.
- A single RPC can omit data or return inconsistent information. The checks do
  not prove provider completeness or prevent a later reorg. Snapshots are
  observations, never canonical accounting entries or trading profits.

## Reused examples and deferred work

Reviewed [viem's event-monitoring example](https://viem.sh/docs/contract/watchContractEvent)
and [bounded getLogs interface](https://viem.sh/docs/actions/public/getLogs).
The implementation uses the already-installed viem ABI decoder and explicit
block-range reads. It does not copy a wallet bot, add a daemon, or install a
new package. Pons source is MIT-licensed for its first-party contracts; only
the public event signature is needed here, not a vendored contract tree.

[Robinhood's network documentation](https://docs.robinhood.com/chain/connecting/)
describes the public RPC as rate-limited and unsuitable for production
infrastructure. This one-shot research command is not a low-latency trading
feed. Provider selection would be a separate reviewed change.

Next implementation gates: independently establish deployment provenance;
decode curve state and per-launch fees; verify supported quote contracts;
handle graduation; then evaluate entries and exits using observations collected
after a declared strategy starts. No price-chart-only fill model or promised
return is implemented. The $200 proposed budget remains unspent.
