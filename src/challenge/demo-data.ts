import { buildReadmeProduct } from "./readme-product.js";

const beforeReadme = `# Synthetic onboarding example

## Installation
Install the synthetic package with the documented command.

## Usage
Run the sample with a small local fixture.
`;

const afterReadme = `${beforeReadme}
## Configuration
Set SYNTHETIC_MODE to local. Do not put credentials in the README.

## Testing
Run npm test and check that the fixture passes.

## License
This section exists only in the synthetic demonstration.
`;

/** Fully local, fixed-input before/after demonstration. It never fetches or saves source text. */
export function buildSyntheticReadmeDemo() {
  const before = buildReadmeProduct({
    repo: "synthetic/readme-onboarding",
    revision: "0".repeat(40),
    retrievedAt: "2026-09-14T00:00:00.000Z",
    hasRepositoryLicense: false,
    readme: beforeReadme,
  });
  const after = buildReadmeProduct({
    repo: "synthetic/readme-onboarding",
    revision: "1".repeat(40),
    retrievedAt: "2026-09-14T00:05:00.000Z",
    hasRepositoryLicense: false,
    readme: afterReadme,
  });
  const afterFindings = new Map(after.findings.map(finding => [finding.id, finding]));
  const changedFindings = before.findings.flatMap(finding => {
    const next = afterFindings.get(finding.id);
    if (!next || (finding.status === next.status && finding.action === next.action)) return [];
    return [{ id: finding.id, before: finding, after: next }];
  });
  return {
    demoVersion: "synthetic-readme-before-after-v1",
    note: "Both reports use local synthetic input. Their revision and retrieval fields are caller-supplied and unverified.",
    before,
    after,
    changedFindings,
  };
}
