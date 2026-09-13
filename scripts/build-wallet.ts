import { build } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");

const entries = [
  ["src/client/index.ts", "index.js"],
  ["src/client/paywall.ts", "paywall.js"],
] as const;

const packages = [
  "@x402/core",
  "@x402/evm",
  "@x402/fetch",
  "@x402/svm",
  "@solana-program/compute-budget",
  "@solana-program/token",
  "@solana-program/token-2022",
  "@solana/kit",
  "@solana/spl-token",
  "@solana/web3.js",
  "viem",
  "zod",
];
interface WalletManifest {
  format: 1;
  dependencies: Record<string, string>;
  assets: Record<string, { sha256: string; bytes: number }>;
}

export async function buildWalletAssets(outputDir = publicDir): Promise<WalletManifest> {
  mkdirSync(outputDir, { recursive: true });

  for (const [entry, outfile] of entries) {
    await build({
      absWorkingDir: root,
      entryPoints: [entry],
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      legalComments: "none",
      minify: false,
      outfile: path.join(outputDir, outfile),
    });
  }

  const versions: Record<string, string> = {};
  for (const name of packages) {
    const packageJson = path.join(root, "node_modules", ...name.split("/"), "package.json");
    if (!existsSync(packageJson)) throw new Error(`cannot resolve bundled package ${name}`);
    versions[name] = JSON.parse(readFileSync(packageJson, "utf8")).version;
  }

  const assets: Record<string, { sha256: string; bytes: number }> = {};
  for (const [, outfile] of entries) {
    const file = path.join(outputDir, outfile);
    const bytes = readFileSync(file);
    assets[outfile] = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.byteLength,
    };
  }

  const manifest: WalletManifest = { format: 1, dependencies: versions, assets };
  writeFileSync(path.join(outputDir, "wallet-bundles.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1]?.endsWith("/build-wallet.ts")) await buildWalletAssets();
