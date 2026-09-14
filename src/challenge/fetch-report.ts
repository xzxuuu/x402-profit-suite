import { githubReadmeReport } from "./github-report.js";

const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error("usage: npx tsx src/challenge/fetch-report.ts <public-owner/repo> <full-commit-sha>");
  process.exitCode = 1;
} else {
  try { console.log(JSON.stringify(await githubReadmeReport(args[0], args[1]), null, 2)); }
  catch { console.error("README acquisition failed; check public repository, commit, source limits, and GitHub availability."); process.exitCode = 1; }
}
