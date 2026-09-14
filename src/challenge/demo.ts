import { buildReadmeProduct } from "./readme-product.js";

// Synthetic input only. No credentials, network, database, server, or wallet.
console.log(JSON.stringify(buildReadmeProduct({
  repo: "synthetic/example", revision: "0".repeat(40),
  retrievedAt: "2026-09-14T00:00:00.000Z", hasRepositoryLicense: false,
  readme: "# Example\n\n## Installation\nRun the documented installer.\n\n## Usage\nSupply a fixture and inspect the output.\n",
}), null, 2));
