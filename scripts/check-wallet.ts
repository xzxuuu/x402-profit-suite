import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWalletAssets } from "./build-wallet.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const checkedInDir = path.join(root, "public");
const tempDir = mkdtempSync(path.join(tmpdir(), "x402-wallet-repro-"));
const files = ["index.js", "paywall.js", "wallet-bundles.json"];

try {
  await buildWalletAssets(tempDir);
  for (const file of files) {
    const expected = readFileSync(path.join(checkedInDir, file));
    const actual = readFileSync(path.join(tempDir, file));
    const expectedHash = createHash("sha256").update(expected).digest("hex");
    const actualHash = createHash("sha256").update(actual).digest("hex");
    if (expectedHash !== actualHash) throw new Error(`wallet asset is not reproducible: ${file}`);
  }
  console.log(`wallet bundles reproducible (${files.length} assets)`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
