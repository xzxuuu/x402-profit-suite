// GET /api/readme-audit?repo=owner/name — README quality audit. Price: $0.03
import { analyzeReadme } from "./readme-analysis.js";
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
  return { repo: meta.full_name, stars: meta.stargazers_count, ...analyzeReadme(readme, Boolean(meta.license)) };
}
