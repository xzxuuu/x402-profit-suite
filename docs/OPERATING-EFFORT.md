# Operating effort log

The effort log records owner-entered time by unit, work date, and broad
category. It gives portfolio reviews a view of recorded attention alongside
spend and outcomes. It does not value time or claim to measure productivity.

Categories: `build`, `operations`, `research`, `sales`, `governance`, and
`maintenance`.

```sh
npm run effort -- summary
npm run effort -- list
npm run effort -- log data 45 2026-09-20 research --key data-review-2026-09-20 --write-mode --confirm
npm run effort -- void <effort-entry-id> --key correction-1 --write-mode --confirm
```

Each entry is 1–1440 minutes; the owner's total across all units on one calendar
date cannot exceed 1440 minutes. Dates must be valid UTC calendar dates and
cannot be in the future. The category, date, and time are immutable after entry. If an entry
is wrong, `void` appends a linked correction; log a new entry with a new key if
needed. Repeating the same key and input is idempotent. Reusing a key for
different data fails.

The remote Portfolio view shows only each unit's active entry count and minutes
for the latest 30 UTC calendar days, plus the window's start and end dates. It
omits entry identifiers, per-entry dates, and categories. A zero means no entries exist in that window, not that no work
occurred. Default storage is the local `data/holdco.sqlite`; those records do
not appear at bh.dev because production uses a separate database. The remote
workspace remains read-only.
