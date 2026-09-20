# Being Human README Reports

README Reports produces a compact documentation checklist: section signals,
follow-up actions, and a SHA-256 identity for the supplied README. It is a small
data product for maintainers reviewing repository onboarding material.

The report detects installation, usage, configuration, testing, and license
headings. License metadata can be true, false, or unknown; unknown is kept
explicit when the acquisition source did not check it. It ignores headings inside fenced examples and HTML comments. A
heading is only a signal: the tool does not test commands, judge whether
configuration guidance is safe or complete, verify license terms, or perform a
security review. Provenance supplied by a caller is labeled unverified. The
GitHub adapter can separately check a pinned public commit response and the
README Git blob bytes, but that is still not independent verification of the
commit tree.

## Reproduce the synthetic before/after example

```sh
npm run readme-demo
```

The command runs locally with fixed synthetic inputs. The first report lacks
configuration, testing, and license sections; the second adds them. The output
contains both full reports, each README hash, and a concise list of changed
findings. Fixed timestamps and synthetic revisions make repeated output stable.
The source text is used to calculate hashes and findings, but is not printed.
No network, database, wallet, or payment integration is involved.

Both reports say `caller-supplied-unverified`: their fixture revision and
retrieval time are examples, not acquired source evidence. The detected license
heading does not establish that a repository is licensed or that its terms are
valid. The GitHub acquisition command leaves repository license metadata
unknown instead of treating an unchecked license as absent. The demo only shows
how README section signals change when headings are
added; it does not establish user demand or product usefulness.

## Acquire a report for a public repository

```sh
npx tsx src/challenge/fetch-report.ts <owner/repo> <full-lowercase-commit-sha>
```

This performs two bounded unauthenticated GitHub API reads for an exact commit
and README. It refuses redirects, has a shared ten-second deadline, enforces
response and decoded README size limits, and checks the Git blob hash. It does
not follow README links, execute repository content, download arbitrary files,
or check repository license metadata. The result is a heuristic review aid.
