import { listArtifactSummaries } from "./kernel/artifact-summaries.js";
import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const args = process.argv.slice(2);

function usage(): never {
  throw new Error("usage: npm run evidence -- [list|json] [limit]");
}

try {
  const command = args[0] && !/^\d+$/.test(args[0]) ? args.shift() : "list";
  if (command !== "list" && command !== "json") usage();
  if (args.length > 1 || (args[0] && !/^\d+$/.test(args[0]))) usage();
  const limit = args[0] ? Number(args[0]) : 20;
  assertRuntimeDatabaseReady();
  const artifacts = listArtifactSummaries(limit);
  if (command === "json") {
    console.log(JSON.stringify({ schemaVersion: "artifact-summary-v1", artifacts }, null, 2));
  } else if (!artifacts.length) {
    console.log("No artifact evidence recorded.");
  } else {
    for (const artifact of artifacts) {
      console.log(artifact.createdAt + " " + artifact.unitId + " " + artifact.kind + " schema=" + artifact.schemaVersion + " retention=" + artifact.retention + " sha256=" + artifact.sha256);
    }
  }
} catch (error) {
  console.error("evidence command failed:", safeErrorMessage(error));
  process.exit(1);
}
