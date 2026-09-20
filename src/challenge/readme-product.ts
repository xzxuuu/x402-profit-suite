import { createHash } from "node:crypto";

export interface ReadmeSnapshot {
  repo: string;
  revision: string;
  retrievedAt: string;
  readme: string;
  hasRepositoryLicense: boolean | null;
}

const rules = [
  { id: "installation", pattern: /^#{1,6}\s+.*\b(install(?:ation)?|getting started|quick\s?start|setup)\b/im, action: "Document prerequisites and a copyable installation command." },
  { id: "usage", pattern: /^#{1,6}\s+.*\b(usage|examples?|tutorial)\b/im, action: "Add a minimal input/output example that a new user can reproduce." },
  { id: "configuration", pattern: /^#{1,6}\s+.*\b(config(?:uration)?|environment(?: variables)?)\b/im, action: "List configuration names, defaults, and how to supply credentials without publishing them." },
  { id: "testing", pattern: /^#{1,6}\s+.*\b(tests?|testing|development)\b/im, action: "Document the test command and expected result." },
  { id: "license", pattern: /^#{1,6}\s+.*\blicen[cs]e\b/im, action: "Declare the license and link to its text." },
] as const;

/** Pure report builder. Input is data, never executed, fetched, logged, or echoed. */
export function buildReadmeProduct(snapshot: ReadmeSnapshot) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(snapshot.repo)) throw new Error("repo must be owner/name");
  if (!/^[a-f0-9]{40}$/.test(snapshot.revision)) throw new Error("revision must be a full lowercase commit SHA");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(snapshot.retrievedAt) || !Number.isFinite(Date.parse(snapshot.retrievedAt)) || new Date(snapshot.retrievedAt).toISOString() !== snapshot.retrievedAt) throw new Error("retrievedAt must be a canonical UTC timestamp");
  if (typeof snapshot.readme !== "string" || Buffer.byteLength(snapshot.readme, "utf8") > 262_144) throw new Error("README exceeds the 256 KiB input limit");
  if (snapshot.hasRepositoryLicense !== null && typeof snapshot.hasRepositoryLicense !== "boolean") throw new Error("license evidence must be boolean or unknown");
  // Ignore fenced examples and HTML comments: headings inside them are not documentation sections.
  let fence: string | undefined;
  const visible = snapshot.readme.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/).filter(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && new RegExp(`^ {0,3}${marker[0]}{${fence.length},}\\s*$`).test(line)) fence = undefined;
      return false;
    }
    if (marker) { fence = marker; return false; }
    return true;
  }).join("\n");
  const findings = rules.map(rule => {
    const sectionPresent = rule.pattern.test(visible);
    const present = sectionPresent || (rule.id === "license" && snapshot.hasRepositoryLicense === true);
    const action = present
      ? "Verify that this section is accurate and usable."
      : rule.id === "license" && snapshot.hasRepositoryLicense === null
        ? "Check repository license metadata and document the result."
        : rule.action;
    return { id: rule.id, status: present ? "signal_found" : "needs_review", action };
  });
  return {
    schemaVersion: "bh-readme-report-v1",
    repo: snapshot.repo,
    provenance: {
      revision: snapshot.revision, retrievedAt: snapshot.retrievedAt,
      readmeSha256: createHash("sha256").update(snapshot.readme, "utf8").digest("hex"),
      hasRepositoryLicense: snapshot.hasRepositoryLicense,
      evidenceStatus: "caller-supplied-unverified",
    },
    findings,
    limitations: "Heuristic section detection, not a security audit or correctness certification. Source identity and retrieval time are supplied by the caller; README source and license metadata are not independently verified. Setext headings are not detected.",
  };
}
