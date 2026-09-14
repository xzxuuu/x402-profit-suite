import { createHash } from "node:crypto";
import { buildReadmeProduct } from "./readme-product.js";

/** Public GitHub only; no credential loading, redirects, retries, or source-text logging. */
export async function githubReadmeReport(repo: string, revision: string, fetcher: typeof fetch = fetch) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(repo)) throw new Error("invalid public repository name");
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("full lowercase commit SHA required");
  const signal = AbortSignal.timeout(10_000);
  const root = `https://api.github.com/repos/${repo}`;
  async function json(url: string): Promise<any> {
    let response: Response;
    try {
      response = await fetcher(url, { method: "GET", redirect: "error", signal, headers: { Accept: "application/vnd.github+json", "User-Agent": "bh-readme-report/1", "X-GitHub-Api-Version": "2022-11-28" } });
    } catch { throw new Error("GitHub request failed or timed out"); }
    if (response.status !== 200 || !response.body || response.redirected) {
      void response.body?.cancel().catch(() => {});
      throw new Error("GitHub source unavailable");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const part = await reader.read();
        signal.throwIfAborted();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 512 * 1024) throw new Error();
        chunks.push(part.value);
      }
    } catch {
      void reader.cancel().catch(() => {});
      throw new Error("GitHub response exceeded deadline or size limit");
    } finally { reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new Error("GitHub response is not valid JSON"); }
  }
  const commit = await json(`${root}/commits/${revision}`);
  if (!commit || commit.sha !== revision) throw new Error("GitHub commit mismatch");
  const sourceUrl = `${root}/readme?ref=${revision}`;
  const file = await json(sourceUrl);
  if (!file || file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string" || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 262_144 || typeof file.sha !== "string" || !/^[a-f0-9]{40}$/.test(file.sha)) throw new Error("GitHub README metadata invalid");
  const encoded = file.content.replace(/[\r\n]/g, "");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== file.size || bytes.toString("base64") !== encoded) throw new Error("GitHub README encoding or size mismatch");
  const blobSha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (blobSha !== file.sha) throw new Error("GitHub README blob mismatch");
  let readme: string;
  try { readme = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("GitHub README must be UTF-8"); }
  // Preserve an optional UTF-8 BOM in the bytes hashed by the product builder.
  if (bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) readme = "\ufeff" + readme;
  signal.throwIfAborted();
  const retrievedAt = new Date().toISOString();
  const report = buildReadmeProduct({ repo, revision, retrievedAt, readme, hasRepositoryLicense: false });
  return {
    ...report,
    acquisition: { sourceUrl, retrievedAt, revision, blobSha, readmeSha256: createHash("sha256").update(bytes).digest("hex"), evidenceStatus: "github-api-observed-blob-checked", licenseMetadataChecked: false },
    limitations: report.limitations + " Acquisition checks GitHub API responses and blob consistency; it is not independent verification of the Git commit tree. Repository license metadata was not fetched.",
  };
}
