# Admin redesign verification

Date: 2026-09-19. Scope: `docs/ADMIN-ROADMAP.md`, increments 1–7.
Local checks use the real ops application with isolated in-memory test data.
No production records, credentials, financial connectors, or access rules changed.

## Acceptance evidence

| Requirement | Evidence | Result |
| --- | --- | --- |
| Seven focused views, homepage dark-green identity | Current HTML and extracted view modules; browser navigation through all seven views | Pass locally |
| Shared shell, legacy hash, browser history, mobile view title | `test/ops-ui.test.ts`; earlier browser alias/Back checks; all-view width audit | Pass locally |
| Independent loading, retry, timeouts, invalid responses, auth clearing, late-response protection | `test/ops-loading.test.ts`; System status integration assertions | Pass |
| Deterministic attention, correct full totals, bounded list and resolvable links | `test/attention.test.ts`, `test/workspace-overview.test.ts`; Overview → selected unit browser check | Pass |
| Selected unit combines evidence, review and planning without currency/cash confusion | `test/portfolio-ui.test.ts`; browser selected-unit checks; exact accounting tests | Pass |
| Work queues, filters, expired approvals, remote read-only/local explicit controls | `test/work-ui.test.ts`, `test/ops-ui.test.ts`, `test/ops-loading.test.ts`; server policy tests | Pass |
| Revenue books separate from jobs/meters, exact totals and sorting | `test/revenue-ui.test.ts`; browser product sorting and mobile table containment | Pass |
| Bounded Activity/Evidence filters, missing matches, shadow lane details, sanitized failures, hash copy | `test/activity-ui.test.ts`, `test/evidence-ui.test.ts`; populated local browser fixtures and actual clipboard success | Pass |
| Unit → supporting records → Back; refresh retains bookmark | Portfolio links, unit hash tests, browser Data → Audit → Back → Evidence → reload | Pass locally |
| System mode, receipt semantics, operating boundaries and release notes | `test/system-ui.test.ts`, loading integration tests; desktop/mobile System inspection | Pass locally |
| Empty and representative populated UI records | UI module tests plus `test/ops-ui.test.ts`; isolated empty app and populated evidence/autonomy fixtures | Pass |
| No new remote writes, publishing, wallet, trade or run controls | Existing private workspace security tests and source review of view-only changes | Pass |
| Final repository/build verification | `npm run verify`: 112 tests plus frontend, wallet and database checks; `npm run build`; `git diff --check` | Pass |
| Authenticated production rendering and loaded private assets | Owner completed sign-in; all three CSS assets, seven scripts and both private JSON requests returned 200 with expected MIME types; seven views inspected | Pass |

## Final responsive and accessibility checks

All seven views were navigated in the browser at 360, 768 and 1440 CSS pixels.
Every view had exactly one visible view-level heading and page width equal to
viewport width. The Revenue table remains intentionally horizontally scrollable
inside its own panel. Prior populated fixture checks cover expanded hashes and
the three autonomy shadow lanes at mobile width.

Computed foreground/background measurements across the local views found a lowest
checked text contrast of 5.36:1 (Overview's final metric label), above 4.5:1.
This is a scoped rendered-style check, not a formal WCAG certification or an audit
of every future data state. Keyboard Tab reached Refresh with a visible solid
2px outline. Enter expanded a native release-note disclosure. Other checkpoints
verified filter focus retention and keyboard-addressable unit links. Emulated
reduced motion produced `scroll-behavior: auto` and zero animated elements.
Temporary viewport and media overrides were reset after inspection.

## Cleanup

Removed unused hero, sidebar-button, service-card, audit-timeline, evidence-card
and release-card selectors, including their responsive rules. Kept the route,
hash, tag and release-area styles still used by the current renderers. Changed
asset URLs are versioned. Portfolio, Work, Revenue, Evidence, Activity and System
have focused render modules; common formatting helpers are injected from the
shell rather than recreated per view. No framework migration was introduced.

## Authenticated production check — completed

The owner completed Cloudflare sign-in on 2026-09-19. The live admin displayed
Read-only workspace. All seven views loaded without unavailable-data errors,
desktop page overflow, or mutation buttons; browser error logs were empty.
System reported Owner authenticated, Workspace writes Disabled, and Financial
execution Disabled. No credentials, cookies or tokens were collected.

Verified Overview → Data unit → Audit (Data filter), browser Back → Data →
Evidence, followed by a reload that preserved the Data filter. Authenticated
reload returned 200 for the three stylesheets, seven scripts, and both private
JSON datasets, with CSS/JavaScript/JSON content types as appropriate. Computed
background and visible layout matched the deployed dark-green theme.

A narrow production check revealed small Revenue-sort and System-tag overflow
at an effective 300px viewport. Commit `41fbd43` fixes this by wrapping section
headers and constraining controls. Local 300px checks passed; post-deployment
production checks also passed at the browser's effective narrow widths (250px
Revenue, 200px System). The browser viewport override was reset and Overview
restored. All 112 tests, repository checks and the build passed after the fix.
Railway deployment `274b61c2-43fb-49e3-b8fb-cd885e113bba` reports SUCCESS for
`41fbd43f71f4a1f0c69988751d9bbd3a7cab979f`. The current stylesheet is
`terminal.css?v=mobile7`. No required redesign verification remains outstanding.

This successful session demonstrates that owner sign-in worked for this check;
it is not a claim that every historical authentication failure has been diagnosed.

### Production verification procedure (retained for future releases)

The owner completes Cloudflare sign-in in the verification browser. Do not
send credentials, codes, cookies or tokens in chat. Once authenticated:

1. Confirm `/admin/` renders the current assets and read-only mode.
2. Inspect all seven views with production records, without invoking paid routes.
3. Follow a unit's supporting-history link and use Back; verify fresh receipts.
4. Confirm no remote mutation controls and no unexpected browser errors.

Do not disable either Cloudflare Access or origin verification to finish this
check. Deployment SUCCESS alone does not establish that owner sign-in works or
resolve the historical redirect-loop report.

Cleanup release `61fbe5c15953d3936aa9a3eb7d12c46a9e7185c5` is deployed: Railway
`bfef4663-e97e-4526-92ae-3f8e268d65e4` reports SUCCESS. The build log also reported
11 dependency audit findings (8 moderate, 3 high) and a future Railway config-file
deprecation. These were not introduced or triaged by the UI cleanup; dependency
remediation and hosting-config migration are separate maintenance follow-ups, not
covered by this UI acceptance report. No automatic dependency upgrades were run.
