// GET /api/readme-audit?repo=owner/name — README quality audit. Price: $0.03
export async function readmeAudit(repo: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("repo must be owner/name");
  const H: Record<string, string> = {
    "user-agent": "x402-profit-suite/0.1",
    accept: "application/vnd.github+json",
    ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
  };
  const [metaR, readmeR] = await Promise.all([
    fetch(`https://api.github.com/repos/${repo}`, { headers: H }),
    fetch(`https://api.github.com/repos/${repo}/readme`, { headers: H }),
  ]);
  if (metaR.status === 404) throw new Error("repo not found");
  const meta = (await metaR.json()) as any;
  let readme = "";
  if (readmeR.ok) {
    const j = (await readmeR.json()) as any;
    try {
      readme = Buffer.from(j.content ?? "", "base64").toString("utf-8");
    } catch {
      readme = "";
    }
  }
  const checks = {
    hasInstall: /install|getting started|quickstart/i.test(readme),
    hasUsage: /usage|example/i.test(readme),
    hasApiDocs: /api|reference/i.test(readme),
    hasLicense: Boolean(meta.license) || /license/i.test(readme),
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
  return { repo: meta.full_name, stars: meta.stargazers_count, score: `${score}/5`, checks, gaps };
}
