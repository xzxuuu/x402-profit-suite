# Evidence-bounded experiment loop

The next local run produces at most one experiment brief, not a business or financial execution. Reuse owner portfolio reviews and their append-only outcomes as the lifecycle; do not introduce a competing review system.

1. Record every unit's eligibility and selection reason. Require an active unit, operating proof, no policy hold, and an unresolved owner review created within 30 days with a future review date. Stable unit priority breaks ties.
2. Permit one unresolved experiment globally. Reserve its owner review before creating artifacts, including on failure, so a new key cannot repeat partially completed work. One experiment per owner review; generated artifacts cannot renew authority.
3. Include the owner thesis, milestone (success criterion), review deadline, local deliverable, and stop conditions in the assessment. No invented success metrics. Artifact completion is not milestone success.
4. Record outcomes using the existing local portfolio outcome command. A missed/superseded outcome blocks that unit pending a fresh review. Outcomes are owner attestations, not independently verified business results.
5. Expose candidate reasons and experiment state in the existing read-only Activity view. Preserve old run compatibility and private-path minimization.
6. Test repeat keys/new keys, stale/missing/future reviews, holds, failed writes, outcomes, and existing shadow boundaries. Run full verification and build before considering deployment.

No scheduler, remote mutation endpoint, live publishing, wallet action, or capital authorization is added. Website and financial decisions remain shadow-only. A skipped run records its decision but creates no repetitive local artifacts.

## Owner workflow

Use the existing `npm run portfolio -- review ... --write-mode --confirm` command to record the thesis, milestone, and future review date. Then run `npm run autonomy -- once --key <unique-key>` locally. The JSON receipt includes the experiment's review ID and all nine candidate verdicts.

After inspecting the local assessment, record an explicit outcome with `npm run portfolio -- outcome <review-id> achieved|missed|superseded --note "..." [--evidence "..."] --write-mode --confirm`. Achieved requires an evidence reference. This records an owner attestation; it never verifies a sale or posts accounting entries. A failed artifact run can be closed as superseded after owner inspection; it cannot silently retry. Existing quarterly review uniqueness remains unchanged; this increment does not allow editing or replacing a quarterly review.

Activity → Runs exposes the candidate reasons and current owner-attested milestone outcome. Old run records without experiments remain readable. No one-shot command is exposed through HTTP.

## Verification receipt

Local verification passed: `npm run verify` (115 tests plus frontend, reproducible-wallet, and database checks), `npm run build`, and `git diff --check`. Tests cover candidate-order stability, missing/stale/future reviews, holds, duplicate and changed keys, failed artifact creation, reservations beyond the 20-run display window, owner outcomes releasing the global reservation, and reviews changed during asynchronous observations. Activity rendering tests include inert hostile text and unresolved-outcome display.

No production run, deployment, real owner review, financial transaction, or live homepage edit was performed for this increment. Browser visual inspection and production verification remain rollout steps.

## Deployment preflight

On the owner's subsequent deployment request, repeated the full verification/build successfully and visually inspected expanded Activity experiment details against a synthetic in-memory local database. The assumption, success criterion, deadline, stop condition, unresolved outcome, candidate reasons, and shadow-only labels render correctly. The synthetic database is not part of deployment. Production rollout is authorized for the read-only presentation; owner reviews and one-shot runs remain local and explicit.

## Production verification — 2026-09-19

- Deployed commit `42250e4e4fb8cf53015eb71b9670fe9783b5486d`; Railway deployment `060f3103-7145-4b4e-b1a9-2cadf3386ae7` reports `SUCCESS`.
- Authenticated `https://bh.dev/admin/#activity/runs` loads successfully as a read-only workspace. Admin HTML, CSS, JavaScript, overview JSON and proposals JSON returned HTTP 200 with expected MIME types.
- Served `activity.js?v=experiment1` contains the new experiment and candidate renderers. No browser warnings or errors were recorded during the reload.
- Production honestly shows zero recorded autonomy runs. No synthetic records, owner reviews, or one-shot executions were added to production. Populated rendering was verified against the isolated local fixture, not claimed as a production result.
- Reloaded and visually checked the public dark-green splash page; it remains unchanged. Temporary local preview was closed.

This documentation-only receipt is retained locally after deployment so it does not trigger another application release.
