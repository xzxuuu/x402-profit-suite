# README onboarding review — synthetic sample

Demonstration only. No client, completed sale, payment, or executed test is
represented here. This sample is AI-drafted and awaits owner review before
external use. All project names and file contents below are synthetic.

Schema: readme-review-sample-v1. Prepared: 2026-09-14.
Sources: the three inline fixtures below, version 1. Freshness: fixed fixture.
Delivery: Markdown. Verification: static comparison only; no commands run.

## Supplied source fixture

`README.md`, lines 1–6:

```markdown
# Parcel Notes
Turn a text file into numbered notes.
## Start
Install Node and run npm install.
Run npm start.
Your notes are ready.
```

`package.json`, lines 1–10:

```json
{
  "name": "parcel-notes-fixture",
  "private": true,
  "type": "module",
  "engines": { "node": "22.x" },
  "scripts": {
    "notes": "node src/notes.js",
    "test": "node --test"
  }
}
```

`src/notes.js`, lines 1–7:

```js
import { readFileSync } from "node:fs";
const filename = process.argv[2];
if (!filename) throw new Error("usage: notes <text-file>");
const lines = readFileSync(filename, "utf8").split(/\r?\n/);
console.log(lines.filter(line => line.trim())
  .map((line, index) => `${index + 1}. ${line}`)
  .join("\n"));
```

## Findings

| Priority | Evidence | User impact | Correction |
| --- | --- | --- | --- |
| High | README line 5; package.json lines 6–9 | The documented `npm start` command has no corresponding script in the supplied manifest. | Document `npm run notes -- <text-file>`. |
| High | README lines 4–6; src/notes.js lines 2–3 | The instructions omit the required input filename, so the supplied entry point throws its usage error. | Provide a small text fixture and pass its path. |
| Medium | README line 4; package.json line 5 | “Install Node” does not communicate the declared Node 22 requirement. | Specify Node 22.x and show a version check. |
| Medium | README line 6; src/notes.js lines 4–7 | Readers cannot tell whether a file is created or where the result appears. | Explain stdout output and show the expected result for a fixed input. |

The supplied fixture does not include a lockfile, tests, or license. This review
does not claim that tests pass, that installation is reproducible, or that any
particular license applies. Those items require additional source evidence.

## Proposed replacement README

````markdown
# Parcel Notes

Convert the nonblank lines of a UTF-8 text file into numbered notes, printed
to your terminal. The command reads the input file and does not modify it.

## Prerequisites

Use Node.js 22.x, as declared in package.json. Check your version:

```sh
node --version
```

Run the following commands from the project root.

## First run

Create `sample.txt` with these contents:

```text
Collect requirements
Review delivery
```

Run:

```sh
npm run notes -- sample.txt
```

Expected application output, inferred from the supplied source:

```text
1. Collect requirements
2. Review delivery
```

npm may also print its script banner. This example has been reviewed statically
but has not been executed. Blank input lines are omitted. Numbering starts at 1.

## Troubleshooting

- `usage: notes <text-file>`: supply a filename after `--`.
- A file-not-found error: check the path relative to the current directory.
- `Missing script: start`: use the documented `notes` script.

## Checks

The manifest declares `npm test`, which runs `node --test`. Test files were not
provided for this review, so test coverage and results remain unverified.
````

## Acceptance checklist and handoff

- Each proposed command maps to the supplied manifest and entry point.
- The required runtime and filename are explicit.
- The first-run example includes input and expected output.
- Unexecuted behavior and missing source evidence are labeled.
- Owner review and any buyer-specific validation remain pending.

For a real engagement, replace these fixtures with an authorized source
snapshot, record its commit or hashes, verify within the agreed execution
boundary, and retain approval for the final artifact references. This sample
contains no customer data and should never be recorded as earned revenue.
