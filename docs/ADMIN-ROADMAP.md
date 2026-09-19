# Being Human admin roadmap

Status: complete. Increments 1–7 deployed; local and authenticated production
verification passed, including the final narrow-screen correction (`41fbd43`).
Baseline: `76027f0`, inspected 2026-09-19.
Target: https://bh.dev/admin/

## Intent

Make the admin a useful daily workspace: see what needs attention, inspect the
supporting records, and understand what happened. Carry the public site's dark
green identity into a compact, readable interface. Build and verify one increment
at a time; this document is the implementation checklist, not a claim of delivery.

This planning increment changes no deployed UI, permissions, or business records.

## Observed baseline

- Seven views: Overview, Portfolio, Revenue, Work, Governance, Evidence, System.
- Portfolio holds cash, concentration, governance debt, decision briefs, autonomy
  runs, planning envelopes, doctrine, and scorecards in one long page.
- Overview spends its first screen on promotional copy and policy cards. Its
  summary mixes request counts with actionable work counts.
- `public/ops/ops.js` renders the entire overview in one function. Refresh uses
  `Promise.all` for overview and proposals; either failure clears both datasets.
- Navigation uses hashes but `replaceState` prevents normal back/forward traversal
  through views. The small-screen CSS hides the current view title.
- Audit and evidence summaries return the latest 20 records. A filter on these
  records cannot honestly be presented as a search of the entire history.
- The server already supplies earnings, product meters, review obligations,
  next work steps, proposals, unit state, and ten recent autonomy runs.
- Remote access is read-only. The same client also supports a separate localhost
  write-mode console. Both must remain usable through the redesign.
- An unauthenticated live request to `/admin/` returns a Cloudflare Access redirect.
  This verifies the entry gate only; it does not verify the authenticated session
  or prove that the previously reported login loop is resolved.

Primary sources: `public/ops/index.html`, `public/ops/ops.css`,
`public/ops/portfolio.css`, `public/ops/ops.js`, `src/control/app.ts`,
`src/control/overview.ts`, `docs/PRIVATE-WORKSPACE.md`, and `test/ops-ui.test.ts`.

## Destination layout

Keep seven top-level views, with clearer responsibilities:

| View | Main question | Content |
| --- | --- | --- |
| Overview | What needs my attention? | Ranked attention queue, compact totals, recent changes |
| Portfolio | How is each unit doing? | Unit list, selected unit review, envelopes, cash and concentration |
| Work | What is the next delivery or decision? | Open jobs, pending proposals, approved local work |
| Revenue | What has been recorded? | Earnings by currency, job values, API performance |
| Activity | What happened? | Separate audit and autonomy tabs; unit lifecycle summary |
| Evidence | What supports the work? | Bounded artifact summaries with filters and hash inspection |
| System | What is running and what can it do? | Access/mode, data freshness, operating boundaries, build notes |

`#governance` becomes an alias for Activity. Existing hashes continue to resolve.
Governance obligations remain accessible through the attention queue and unit
review rather than as a second competing dashboard. Move doctrine to a collapsed
Portfolio reference section. Move full boundary explanations to System; keep a
compact, always-visible mode label in the shell.

## Visual rules

- Near-black background and green accent from `public/home.css`; use the same
  vector circle-and-dot mark and the name Being Human.
- Use monospace for navigation, headings, values, and identifiers; use a readable
  system font for longer explanations. Use tabular figures for numeric columns.
- Thin borders, restrained corners, compact headings, generous space between
  tasks. No decorative hero, slogans, terminal boot text, or simulated activity.
- No blinking cursor, scanlines, or glow over dense admin data. Reserve motion
  for necessary loading feedback and respect reduced-motion preferences.
- Status requires text as well as color. Target WCAG AA contrast, visible focus,
  usable touch controls, and layouts at 360, 768, and 1440 CSS pixels.
- Version changed asset URLs on every release; test actual loaded styles after
  deployment. The public stylesheet cache mismatch must not recur here.

## Increment 1 — shared shell and navigation

Status: deployed (`9311940`, `3a8e86e`); locally verified. Depends on: nothing.

Scope: apply shared colors/type/mark; remove promotional intros; retain current
content while assigning the destination view names. Move boundaries to System
and autonomy into Activity. Keep the view title visible on mobile. Implement
bookmarkable views, hash aliases, and back/forward navigation. Use normal links
where navigation semantics fit, with an accessible current-view indicator.

Files: `public/ops/index.html`, `ops.css`, `portfolio.css`, `ops.js`;
`test/ops-ui.test.ts` for navigation behavior.

Acceptance: all existing data sections remain reachable exactly once; old hashes
work; refreshing a bookmarked view preserves it; back/forward works; keyboard
navigation and focus are visible; no horizontal page overflow at target sizes.
Verify the local write-mode controls remain gated by the actual server mode.
Do not add metrics, endpoints, or business behavior in this increment.

## Increment 2 — reliable loading and freshness

Status: deployed (`dcb1cdc`) and verified locally. Depends on: 1.

Scope: separate overview and proposal loading state, add bounded request timeout
and retry, distinguish sign-in expiration from network/server failures, validate
JSON responses before rendering, and record the last successful refresh time per
dataset. A failed proposals request must not erase freshly loaded overview data.
Authentication loss must clear private content and provide a `/login` link.
Transient errors may retain prior data only with a prominent stale timestamp;
disable any local mutation controls until relevant data is fresh again.

Files: `public/ops/ops.js`, `src/control/overview.ts` if server snapshot time is
needed, and `test/ops-ui.test.ts`.

Acceptance: exercise first load, empty results, timeout, malformed/HTML response,
401/403, partial failure, repeated refresh, recovery, and an older response arriving
late. No unhandled rejection or misleading zero. Freshness describes receipt or
snapshot time, never independent evidence verification. No background polling yet.

## Increment 3 — Overview attention queue

Status: deployed (`05ff5b3`) and locally verified. Depends on: 2.

Scope: replace the current hero and request counters with a short, deterministic
queue. Rank overdue deliveries/milestones first, then due reviews, pending owner
decisions, then ordinary next steps. Break ties by due date and stable source key.
Use existing work, governance-debt, and proposal data. Label the source and reason
for each item and link to its destination view and selected record or unit.
Show at most eight items plus accurate category totals and links to the full view.

Files: a small pure attention selector under `src/control/` or in the client
according to DTO needs; overview DTO, client, HTML, and selector tests.

Acceptance: deterministic ordering; no duplicate source item; overdue dates in
UTC; paused-unit state visible; missing dates not invented; empty queue explained.
Do not infer global totals from a truncated list. If full counts are needed, add a
bounded summary query and test it against more records than the displayed limit.
No generated priority scores, model calls, or automatic actions.

## Increment 4 — Portfolio unit review

Status: deployed (`de2052e`) and locally verified. Depends on: 3.

Scope: replace repeated large cards with a compact unit list and one selected
unit panel. Combine its scorecard, decision brief, review milestone, planning
envelope, and evidence counts. Keep cash and concentration in a compact portfolio
summary; make doctrine optional. Add unit-state and attention filters with clear
counts. Preserve unit selection in the URL and accept queue deep links.

Files: portfolio renderer extracted from `ops.js`, `portfolio.css`, HTML;
existing portfolio/decision DTOs and tests only where genuinely needed.

Acceptance: each unit can be selected with keyboard; filters preserve or explicitly
reset selection; empty/missing review states are clear; currencies stay separate;
planning ceilings are not labeled available cash. Evidence counts and request
counts retain their distinct meanings. No unit lifecycle or budget writes.

## Increment 5 — Work and Revenue clarity

Status: 5a deployed (`266b9b5`); 5b deployed (`21ce368`). Depends on: 4. Deliver as two separate commits/checkpoints.

5a Work: compact tabs for jobs, pending proposals, and approved local work. Show
status, deadline/expiry, next step, and expandable existing technical details.
Add filters for status and unit where the source supports them. Remote mode shows
review information; local mode retains its existing explicit approval workflow.

5b Revenue: separate recorded earnings, freelance workflow amounts, and API
request meters into clearly labeled sections. Use compact product rows, sortable
by existing numeric values, with definitions near relevant columns. Keep currency
totals exact; do not aggregate different currencies or turn meters into earnings.

Files: client view renderers, HTML/CSS, existing revenue/payment tests and targeted
UI tests. No new market feeds, revenue recognition logic, or financial connectors.

Acceptance: remote has no mutation controls; local proposal hashes, expiry,
idempotency and approval checks still apply; long text and empty queues render
cleanly; sorting is numeric and stable; no chart implies unavailable time history.

## Increment 6 — Activity and Evidence inspection

Status: 6a Evidence deployed (`d7748bd`); 6b Activity deployed (`881332b`). Depends on: 5.

Deliver Evidence and Activity as separate checkpoints so filtering, clipboard
behavior, and the autonomy lane presentation can each be reviewed independently.

Scope: Activity separates audit events from autonomy runs. Render concise rows
with expandable detail, outcomes, timestamps, and unit filters. Each autonomy
run exposes website, spot, and yield shadow verdicts separately, including source,
quote age, hypothetical size, costs, and gates. Evidence supports unit/kind/retention
filters and explicit hash inspection/copy with success/failure feedback.

Start with the existing bounded datasets and label filters “within latest 20”
(ten for runs). Historical pagination is deferred until a concrete need is shown;
do not silently expand database reads or imply a complete search.

Files: client renderers, HTML/CSS, existing audit/artifact/autonomy DTO tests.

Acceptance: filters never invent matches; an empty filtered result differs from
no recorded data; failed runs show sanitized errors; raw artifact contents, paths,
and arbitrary metadata remain absent. No “run”, publish, wallet, or trade buttons.
Stored hashes are labeled as stored identity, not freshly verified bytes.

## Increment 7 — integrated release and handoff

Status: complete. Cross-view handoffs (`97b317f`), System (`c25011b`), cleanup (`61fbe5c`), and narrow-screen fix (`41fbd43`) deployed. Local and authenticated production verification passed. Depends on: 1–6.

Scope: complete System layout, prune obsolete CSS and duplicated render helpers,
update build notes and workspace documentation, and verify the whole workflow.
Extract view render functions as each view changes; do not add a framework rewrite.

Acceptance: navigate Overview → selected unit → supporting Activity/Evidence;
back/forward restores a useful view; refresh and errors preserve truthful state;
every view works with empty and representative populated fixtures; mobile layout,
keyboard focus, contrast and reduced motion checked. Run `npm run verify` and
the required build checks before release. Inspect the actual deployed assets and
an authenticated read-only session where available. If owner sign-in is needed,
record that specific verification as pending rather than weakening the gate.

## Delivery discipline

1. Start from a clean status inspection and read the current increment. Record
   its start and any discovered dependency here.
2. Implement only that increment. Preserve unrelated work. Make routine UI
   decisions without adding approval steps; document material scope changes.
3. Verify behavior with representative local fixtures and targeted tests. Avoid
   tests that merely assert exact cosmetic strings or CSS implementation details.
4. Run repository release checks before deployment. Inspect actual rendered
   output locally and the live version after rollout. Update the status and add
   commit, checks, visual evidence, and any remaining limitation below.
5. Deploy a coherent increment through the existing Git/Railway workflow. Record
   the preceding known-good revision for a scoped revert. No database migration
   is anticipated; assess one separately if later evidence requires it.
6. Begin the next increment only after the current acceptance criteria pass.

## Scope boundaries

Keep Cloudflare and origin identity verification, the remote GET/HEAD boundary,
private no-store responses, text-only rendering of untrusted records, and local
write protections. This roadmap does not enable remote mutations, recurring
autonomy, public publishing, or live financial execution. Those require their own
feature scope and tests. Do not add generic “AI insights,” fabricated telemetry,
unused charts, or a global search that cannot search the underlying records.

## Progress ledger

| Increment | Status | Commit / evidence |
| --- | --- | --- |
| Planning | Complete | Source review and unauthenticated live access check; this document |
| 1 Shell | Deployed | `9311940`, `3a8e86e`; 81 tests pass; targeted navigation tests pass after skip-link fix; all seven views fit 360px; Portfolio fits 768/1440px; browser back and legacy hash verified; original DOM IDs retained exactly once |
| 2 Loading | Deployed | `dcb1cdc`; 87 tests pass; six loading tests cover partial failure/recovery, authentication, timeout/late response, invalid data, and local control disabling; browser checks cover successful receipt times and synthetic proposal outage |
| 3 Attention | Deployed | `05ff5b3`; 91 tests pass; full snapshot counts and bounded display, stable ordering, duplicate keys, missing dates, UTC and paused state tested; browser verified unit deep-link focus and mobile overflow |
| 4 Portfolio | Deployed | `de2052e`; 94 tests pass; selected records, filters, deep links, empty states, auth clearing; real local app checked at 360/768/1440px without overflow |
| 5a Work | Deployed | `266b9b5`; 98 tests pass; queue filters, deep links, loaded/full totals, unavailable states and expired local-action controls; browser checked synthetic job link, empty pending queue and 360px fit |
| 5b Revenue | Deployed | `21ce368`; 102 tests pass; production build passes; exact currency totals and numeric sorting; desktop and 360px browser checks |
| 6a Evidence | Deployed | `d7748bd`; 105 tests and build pass; unit/kind/retention filters, expandable identity, clipboard feedback; populated desktop/mobile browser checks |
| 6b Activity | Deployed | `881332b`; audit and autonomy separation; bounded unit filters; separate shadow lanes; 108 tests and build pass |
| 7 Integrated release | Complete | `97b317f` links, `c25011b` System, `61fbe5c` cleanup, `41fbd43` narrow-screen fix; local and authenticated production checks pass |

Completion means all implementation acceptance criteria have recorded evidence.
The planning pass alone does not complete the broader admin improvement goal.

### Completion receipt

The owner completed sign-in and authenticated production verification passed on
2026-09-19. All seven views render in read-only mode; three stylesheets, seven
scripts and both private JSON requests returned 200 with expected content types.
Unit-history navigation, Back and reload-preserved filters passed. No browser
errors or remote mutation buttons appeared. The production narrow-screen check
found and then verified a correction to Revenue/System header wrapping.
Final deploy: `41fbd43f71f4a1f0c69988751d9bbd3a7cab979f`, Railway
`274b61c2-43fb-49e3-b8fb-cd885e113bba` SUCCESS. All 112 tests and build pass.
See `docs/ADMIN-VERIFICATION.md` for the complete evidence matrix. Earlier pending
sign-in notes below are historical checkpoints, superseded by this receipt.

### Final local audit and cleanup

See `docs/ADMIN-VERIFICATION.md` for the requirement-by-requirement evidence matrix
and the exact outstanding production check. Removed 3,673 bytes of unused CSS
across the base and override stylesheets. Current route/hash/shared styles remain.
All seven views fit 360/768/1440px; the lowest checked text contrast was 5.36:1.
Keyboard focus and Enter disclosure behavior passed. Reduced-motion emulation
showed automatic scrolling and no animations. Repository verification (112 tests
plus frontend/wallet/database checks), build and diff checks pass.

A fresh production browser visit still reaches Cloudflare Access sign-in. No owner
session is available, so authenticated private-asset/production-data inspection
remains unverified. This is now the only remaining rollout acceptance check after
the cleanup deploy. It does not authorize bypassing the gate or claim the old
redirect-loop report is resolved. Scoped cleanup revert baseline: `c25011b`.
Railway deployment `bfef4663-e97e-4526-92ae-3f8e268d65e4` reports SUCCESS for
`61fbe5c15953d3936aa9a3eb7d12c46a9e7185c5`.

### Increment 7 System checkpoint

System now has per-dataset browser receipt status, an explicit current action mode,
server-reported operating boundaries, and compact expandable release history.
Receipt timestamps are not health checks, evidence verification, or live quote
ages. Refresh and partial failures disable the displayed action mode; auth loss
clears receipt timestamps. The existing refresh flow drives this view without
polling or new endpoints. Boundary and release rendering moved out of `ops.js`
into `system.js`. Release notes cover already deployed admin work and unit links.

Tests cover read-only/local mode, partial failures, missing results, refresh,
authentication loss and late responses, plus text-only notes/boundary rendering.
The real isolated app was checked on desktop and at 360px: no page overflow,
matching monospace headings, distinct receipts and collapsible release rows.
Scoped revert baseline: `97b317f`. Cleanup and the full final audit remain open.
Release checks pass: `npm run verify` (112 tests plus frontend/wallet/database
checks), `npm run build`, and `git diff --check`.
System Railway deployment `fbfca0ec-1f4f-4855-af48-6a8c8e0e300e` reports SUCCESS
for `c25011b5ce62378d336c21122414bfa80be5a289`. Authenticated production UI and
private asset verification remain pending; no owner session was used for local QA.

### Increment 7 integration findings — unit handoffs

The first integration audit found that selected units lacked direct links to their
supporting history. Portfolio now links to unit-filtered Audit, Autonomy and
Evidence bookmarks. Destinations retain the requested unit even when absent from
their bounded snapshot; they never silently substitute another unit. Editing a
filter leaves linked-unit mode so refreshing does not undo the owner's choice.
Authentication clearing remains effective after hash navigation.

`npm run verify` passes (110 tests plus frontend, wallet and database checks) and
`npm run build` passes. Browser checks covered selected Data → Audit, browser Back
to Data, Data → empty Evidence, and the reloadable unit bookmark. New tests cover
absent-unit links, hash clearing on manual filter edits, and auth clearing.
Workspace navigation documentation now explains the bookmarks and bounded scope.
System layout, obsolete CSS/helper cleanup, release notes, and the final integrated
accessibility/production audit are still open. Scoped revert baseline: `881332b`.
Railway deployment `9ec5cd5f-b294-4594-bcdf-52469110e14e` reports SUCCESS for
`97b317fc5587dfdb966fb7b2cfd2f850f4dfb659`. Authenticated production inspection is
still pending; deployment success is not evidence of an authenticated UI check.

### Increment 6b implementation notes

Activity uses bookmarkable Audit and Autonomy links with independent unit filters
within the latest 20 events and ten runs. Native disclosure rows keep the default
view compact. The legacy Governance hash selects Activity/Audit; browser history
returns to the previous history view. Current unit state remains available in a
collapsed reference section and is explicitly not historical event-time state.

Each run shows start/completion timestamps and policy outcome, with separate
website, spot and yield sections. Missing lanes say not recorded, not eligible.
Recorded quote time and age-at-decision are distinguished from current freshness.
Hypothetical size, source, costs and gates remain separate fields. Failed runs use
the sanitized owner-machine instruction; authentication clearing drops cached
records. There are no run/publish/wallet/trade controls and no expanded DTO reads.

`npm run verify` passes (108 tests plus frontend, wallet and database checks),
`npm run build` passes, and `git diff --check` passes. Browser checks used synthetic
in-memory events/runs: direct Autonomy bookmark, three populated shadow lanes,
Audit switching, browser Back, and 360px expanded layout without page overflow.
Scoped revert baseline: `d7748bd`.
Railway deployment `392da948-a175-4328-9a5a-e6006a42462d` reports SUCCESS for
`881332b0004ee181af6087a46f736f23aefa70ca`. Authenticated production inspection and
private asset verification remain pending for the integrated release.

### Increment 6a implementation notes

Evidence has composable unit/kind/retention filters over the existing latest-20
DTO, with loaded/matching counts and separate empty-data/no-match messages.
Native disclosure rows reveal stored hash, schema, and recorded timestamp. Copy
success/failure is announced without exposing clipboard errors. Hashes remain
explicitly stored identity, not a live verification; paths, metadata and contents
remain absent. Authentication clearing drops the snapshot and invalidates pending
copy feedback. Keyboard focus stays on the selected filter after rendering.

Tests cover composed filters, exact hash copying, failure feedback, empty states,
authentication clearing and late clipboard completion. Browser checks used two
synthetic records in an isolated in-memory test app: filtering, disclosure, actual
copy success, retained filter focus, and 360px layout without page overflow.
No database reads or endpoints were expanded. Scoped revert baseline: `21ce368`.
Release checks pass: `npm run verify` (105 tests plus frontend, wallet and database
checks), `npm run build`, and `git diff --check`.
Railway deployment `e915f9dd-8b00-4dd9-9748-0c4f35c44531` reports SUCCESS for
`d7748bd511edf27a746f1336de4fa8f25c4d8127`. Authenticated production UI and private
asset verification remain pending for the integrated release.

### Increment 5b implementation notes

Revenue now separates recorded earnings, job workflow values, and API request
meters. Totals stay within each currency and use exact decimal arithmetic;
metered-value sorting also preserves precision beyond JavaScript Number limits.
No-request products display an unavailable completion rate, not an implied 100%.
The extracted renderer clears its snapshot on authentication loss, so sorting
cannot restore private data. Tests cover these cases and non-mutating stable sort.

`npm run verify` passes (102 tests plus frontend, wallet and database checks), and
`npm run build` passes. The isolated read-only app was inspected in the browser:
desktop layout, alphabetical sorting, empty accounting sections, and a 360px
viewport with no page overflow; only the table scrolls horizontally. No endpoints,
accounting rules, connectors, or permission changes were introduced.
Preceding known-good revision for a scoped revert: `f4122a1`.
Railway deployment `c0b96fa9-5ee9-4ece-8011-6539438bae0f` reports SUCCESS for
`21ce368d842882392307535b1fd21457a30df9ef`. Authenticated production UI and loaded
private assets remain an integrated-release verification item; no owner session
was available in the verification browser.

### Increment 1 rollout evidence

Railway deployment `026fecc2-b9f3-4069-8455-60cc66f74a89` reports SUCCESS for
`3a8e86e01cc65f2a131f8559c6ef5328127fc7e4`. Local rendering used an isolated test
database through the real read-only ops app, not production data. Existing UI
fixtures also exercise populated records. The live `/admin/` route displays the
Cloudflare owner sign-in page in the verification browser. No owner session was
available there, so production visual verification after authentication is still
pending; this is not evidence that the historical login-loop issue is resolved.
Previous deployment baseline for a scoped shell revert: `76027f0`.

### Increment 2 implementation notes

Requests have a ten-second deadline, including JSON body parsing. Refresh is the
explicit retry; concurrent refresh clicks do not launch duplicate work. Company
data and proposals have separate last-received timestamps. Failed datasets clear
their values instead of retaining stale records; a last-received label gives
context without presenting old numbers as current. This chooses the conservative
option allowed by the plan's optional stale-data retention.

401/403 and followed authentication redirects clear both datasets immediately.
Late successful results cannot repopulate an expired session. Local mutation
controls disable when refresh begins and are rendered only when both datasets
are fresh and the server explicitly reports write mode. Synthetic local browser
verification confirmed that a proposal outage leaves company/work data visible.
Railway deployment `2d14d56b-ebed-4679-b26a-468fe878aee6` reports SUCCESS for
`dcb1cdc4d517193796975e02b3ee5a985cbbadb9`. Authenticated production UI inspection
remains an integrated-release check; this deployment does not claim to resolve
the owner's historical login-loop report.

### Increment 3 implementation notes

`src/control/attention.ts` derives the top eight attention items and complete
category totals from existing work, proposal and governance snapshots. Governance
now exposes an internal complete snapshot before applying its existing display
limit. The remote attention DTO omits proposal payloads and private job copy.
An integration fixture with 35 jobs verifies totals beyond the work-list cap.

Deep links select and focus job, proposal, or unit cards; invalid hashes fall
back safely. The bounded Work list includes any additional selected attention
jobs so queue links cannot target rows omitted by the ordinary display limit.
No records are mutated. Existing request meters remain in Revenue.
Railway deployment `990110b9-ae78-42c5-8a43-e3838f8e5322` reports SUCCESS for
`05ff5b3f2dd3eb810b9b72d19823bc88d4cf1a39`. Authenticated production inspection
remains pending for the integrated release.

### Increment 5a implementation notes

Work has bookmarkable Jobs, Pending decisions, and Approved local work queues.
Filters operate on the loaded records and say so. The overview DTO adds exact
open-job/loaded counts; it does not expose private client copy. Job/proposal links
select the appropriate queue and reset incompatible filters before record focus.
The controller reads rendered rows instead of retaining another private snapshot.

Proposal state and expiry are visible together. Expired or invalid expiry windows
do not expose approve/execute controls, while rejection remains available in local
write mode. The existing server approval/hash/idempotency/expiry checks remain
authoritative. Remote mode still renders no mutation controls. No endpoints or
write permissions were added. Browser checks used an isolated synthetic job.
Railway deployment `a7c179cb-bf36-45ee-8f97-59b05078dab4` reports SUCCESS for
`266b9b5b9c1966088666317a8dd968872ecd2f33`. Authenticated production inspection
remains pending for the integrated release.

### Increment 4 implementation notes

Portfolio uses `public/ops/portfolio.js` for selection, filters, and unit detail.
One unit's scorecard, milestone, planning envelope and decision brief are shown
together. Native links preserve unit bookmarks and keyboard access. Filter changes
retain a matching selection or explicitly announce its replacement/clearing;
incoming unit links clear incompatible filters with a message.

Cash/concentration, governance obligations, and capital principles remain in
expandable sections. Planning values explicitly say they are not available cash.
Full governance obligation membership feeds the attention filter, so a historical
obligation outside the displayed first 20 cannot silently hide a unit's needs.
No write paths were added. Browser checks confirmed selection and empty states;
tests confirm that authentication clearing also drops the cached unit snapshot.
Railway deployment `4e5b014c-0e4c-4b00-8b68-f87bda00b9ba` reports SUCCESS for
`de2052e43c52db7e859fe58a13edc25906858c24`. Authenticated production inspection
remains pending for the integrated release.
