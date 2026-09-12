// GET /api/github-stats?repo=owner/name — via public GitHub REST. Price: $0.02
// Set GITHUB_TOKEN (any PAT, zero scopes ok) for 5000/hr instead of 60/hr shared.
const GH_HEADERS: Record<string, string> = {
  "user-agent": "x402-profit-suite/0.1",
  accept: "application/vnd.github+json",
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
};
export async function githubStats(repo: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("repo must be owner/name");
  const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: GH_HEADERS });
  if (r.status === 404) throw new Error("repo not found");
  if (!r.ok) throw new Error(`github ${r.status}`);
  const j = (await r.json()) as any;
  return {
    repo: j.full_name,
    stars: j.stargazers_count,
    forks: j.forks_count,
    openIssues: j.open_issues_count,
    language: j.language,
    topics: j.topics ?? [],
    updatedAt: j.updated_at,
    url: j.html_url,
  };
}
