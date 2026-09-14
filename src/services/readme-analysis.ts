/** Compatibility scoring for the existing Base endpoint. Keep changes versioned. */
export function analyzeReadme(readme: string, hasRepositoryLicense: boolean) {
  const checks = {
    hasInstall: /install|getting started|quickstart/i.test(readme),
    hasUsage: /usage|example/i.test(readme),
    hasApiDocs: /api|reference/i.test(readme),
    hasLicense: hasRepositoryLicense || /license/i.test(readme),
    hasCi: /ci|github actions|badge/i.test(readme),
    length: readme.length,
  };
  const score = [checks.hasInstall, checks.hasUsage, checks.hasApiDocs, checks.hasLicense, checks.hasCi].filter(Boolean).length;
  const gaps = [
    !checks.hasInstall && "add install/quickstart",
    !checks.hasUsage && "add usage example",
    !checks.hasApiDocs && "add API reference",
    !checks.hasLicense && "declare license",
    !checks.hasCi && "add CI/status badge",
  ].filter(Boolean);
  return { score: `${score}/5`, checks, gaps };
}
