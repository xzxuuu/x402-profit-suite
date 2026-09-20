# Research Agent

The Research Agent is a local, owner-started, deterministic one-shot process for
crypto reference collection, optional exact-address Base and Pump.fun mint
profiles, and defensive source review. It is intentionally a small
evidence-gathering tool, not an autonomous financial or offensive agent. It
does not use an LLM: policy and result selection are deterministic, and the
recorded model field is `null`.

## Run it

Use the repository checkout with Node 22 and development dependencies installed
(`npm ci`). It uses the same local SQLite database and artifact directory as
the rest of this checkout. In production mode, the existing database readiness
check must pass before a run starts.

The one-shot form is `npm run research -- once [--key KEY] [--token 0x<40 hex
digits>] [--pump-mint <Solana address>]`. The Base token option accepts one
non-zero 20-byte hexadecimal address and normalizes it to lowercase. The
Pump.fun option accepts one non-zero 32-byte base58 Solana address. Both are
owner-supplied exact inputs; no mint discovery, hype-based selection, or
watchlist scan is performed.

```bash
# One owner-started run. The default idempotency key is research:<UTC date>.
npm run research -- once

# Choose a stable key explicitly when needed.
npm run research -- once --key crypto-review:2026-09-20

# Optionally profile exactly one Base contract address (read-only).
npm run research -- once --key token-review:2026-09-20 --token 0x1111111111111111111111111111111111111111

# Optionally profile one exact Solana mint and its derived Pump bonding curve.
npm run research -- once --key pump-review:2026-09-21 --pump-mint <base58-mint-address>

# Inspect recent local run summaries without starting a run.
npm run research -- list

# Inspect one run's verified artifact summaries and heuristic finding locations.
npm run research -- show research-11111111-1111-4111-8111-111111111111
```

A key can be used only once: repeating it returns the originally recorded run
instead of fetching data or creating artifacts again. Concurrent runs are
serialized by a database lock. There is no scheduler, background runner, or
HTTP endpoint for starting a run. The `list` command shows at most the 20 most
recent records. If today's default key has already been used, provide a new
explicit `--key` to run the optional profile.

`list` and `show` use an existing SQLite database through read-only mode; they
do not bootstrap or migrate it. `show` requires the exact run ID printed by
`list`. Before displaying an artifact summary, it verifies the lane's expected
kind and schema, active artifact row, run/snapshot provenance, ID-derived path,
file type, size, UTF-8 JSON, and SHA-256 receipt. Output is curated and bounded:
it omits source excerpts, RPC endpoint URLs, absolute paths, and raw artifact
JSON. The Pump profile retains only a fixed reference to Pump's official
program documentation and decoder version.
Security output contains only heuristic rule/severity and source-relative line
locations plus source hashes; findings are leads, not proof or an audit. This
command is local and read-only; it neither starts a run nor exposes artifact
contents through bh.dev.

## Lanes and evidence

| Lane | Input | Result and limits |
|---|---|---|
| Crypto Intelligence | One GET to the code-fixed CoinGecko simple-price URL for BTC, ETH, and SOL, when the `data` unit is active. | Records returned USD prices and any supplied 24-hour changes, retrieval time, source snapshot, and prior local observation for context. The provider response has no per-quote timestamp; “fresh” means retrieved now, not independently verified market-data age. The admin age shows time since local retrieval, not upstream quote age. One source is not corroboration. The comparison is not a score, signal, forecast, edge estimate, or trade recommendation. |
| Base Token Profile | Only when `--token` is explicitly supplied and `data` is active: the one normalized, non-zero 20-byte address is queried through fixed `https://mainnet.base.org` JSON-RPC on Base mainnet (chain ID 8453). | Captures runtime bytecode hash/size, selected ERC-20 metadata, optional `owner()`, and raw EIP-1967 implementation, beacon, and admin slot values. All state reads use one pinned block number; its hash is checked before and after. This is 1 initial request plus up to 12 additional read-only RPC POSTs (13 total maximum): chain ID, head, two block-header reads, code, five metadata/owner calls, and three storage-slot reads. Fewer may occur if an earlier read fails. No arbitrary URL or caller-provided RPC endpoint is accepted. |
| Pump.fun Mint Profile | Only when `--pump-mint` is explicitly supplied and `data` is active: one exact base58 mint and its PDA derived from the fixed Pump program ID are read together via one fixed `getMultipleAccounts` request at `finalized` commitment on Solana mainnet. | Verifies the mint account's owner against the SPL Token and Token-2022 program IDs, hashes the account data, and decodes only the common 82-byte mint base. It checks the derived account owner and the official Pump `BondingCurve` discriminator before decoding the stable five-u64-plus-completion prefix. The observed slot, decoder version, account lengths, and hashes are recorded. Unsupported owners/layouts remain unknown or unconfirmed. Token extensions and trailing Pump fields are not decoded; the quote mint is reported only if its documented offset is present. Completed curves omit reserves, and no post-graduation pool read is made. |
| Authorized Security | The local checkout's `src/` TypeScript and TSX files, when the `security` unit is active. | Bounded deterministic AST heuristics look for selected dynamic-code, shell-execution, and DOM HTML-sink patterns. Findings contain source-relative locations and file digests, not source excerpts. Only source files are reviewed; data flow, runtime behavior, dependencies, non-TypeScript code, and exploitability are not established. A finding is a lead, not proof or a security audit. |

The Base token profile is descriptive evidence, not a token-safety or investment
verdict. It does not establish sellability, transfer taxes, liquidity-pool
custody or locks, holder distribution, or market depth; it does not enumerate
all privileged roles, hidden controls, upgrade paths, or implementation
behavior. The implementation and beacon slots are reported as raw values but
their targets are not fetched or verified. Under [EIP-1967](https://eips.ethereum.org/EIPS/eip-1967), the beacon slot is only relevant when the implementation slot is empty; this profile reports both slots but does not call `implementation()` on a beacon. If both slots are populated, the report marks the state ambiguous/nonstandard and selects neither as verified active logic. A runtime bytecode hash does not verify source code, compiler settings, or an audit. An address is normalized to lowercase and must be exactly one non-zero 20-byte hexadecimal address; no address-discovery process runs. The run record stores only a SHA-256 digest of that address, so a failed or interrupted lookup remains attributable without persisting the raw input.

The optional EIP-1967 admin slot is also a raw address field, not a verified
administrator identity or effective upgrade authority. The profile does not
call, inspect, or resolve its address, compare it with `owner()`, or establish
who can change implementation state.

Paused, archived, or otherwise inactive units are skipped. The run records its
policy version, input hash, lane verdicts, source-snapshot identifiers, artifact
receipts, timestamps, and bounded failure reasons in SQLite. Successful active
lanes can each create one local artifact with a SHA-256 receipt: the crypto
reference, the optional single token profile, and the local source review. A
run can therefore create at most four artifacts: crypto reference, Base token
profile, Pump.fun mint profile, and local source review. These files and records stay
in the local checkout; the command does not publish or upload them. A run-key
replay with the same optional profile inputs returns the original run; reusing a
key with different Base or Solana address inputs fails and requires a new key.
Policy v3 reads and preserves prior v2 run records. Public-read attempts are
persisted immediately before each fixed request so interrupted runs do not
silently undercount requests that may already have left the process.
Local scanning is bounded by file, byte, directory, depth, and entry-count
limits. It ignores symlinks and opens regular source files without following a
final-component symlink.

## Explicitly out of scope

This version does not:

- place an order, create a real or paper position, deposit, lend, custody,
  grant an allowance, or sign a wallet transaction;
- send requests to security-program targets, scan arbitrary hosts, exploit
  vulnerabilities, or infer authorization from public bounty listings;
- submit a report, disclose a finding, contact a buyer, send a message, or
  publish to bh.dev or another website;
- change API routes or prices, create accounting earnings, or spend on a model,
  data provider subscription, or external service.

Public network activity is limited to the fixed CoinGecko GET in the Crypto
Intelligence lane and, only when `--token` is explicitly supplied, read-only
JSON-RPC POSTs to the fixed Base mainnet endpoint, or one read-only batched
JSON-RPC POST to the fixed `https://api.mainnet.solana.com` endpoint when `--pump-mint` is
supplied. The Pump profile does not query a market-data API or fetch mint
metadata URLs. No user-supplied URL is fetched. Local SQLite state and local artifact files are written as the durable
audit trail. If a lane's evidence is missing, invalid, or unavailable, the
result remains missing/insufficient or failed; the agent does not fill gaps
with a model guess.

## Rollout boundary

Keep this command local and owner-triggered. Adding a scheduler, model provider,
new data source, remote control, target testing, external submission, public
publishing, or financial execution requires a separate design, policy gates,
tests, and explicit authorization. Nothing in the existing portfolio or
revenue-pipeline permissions grants that authority.

The Pump research boundary follows Pump's [published program documentation](https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md)
and [IDL](https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json),
which describe the bonding-curve PDA and account fields. This profile reads
current chain state from Solana RPC; it does not use Pump's frontend API, copy
reward-board APR/APY estimates, or infer a trading edge from the comparison site.
