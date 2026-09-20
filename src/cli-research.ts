import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { listResearchAgentRuns, runResearchAgent } from "./kernel/research-agent.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const USAGE = "usage: npm run research -- once [--key unique-key] [--token 0x<40 hex digits>] | list";

function parseOnceOptions(args: string[]): { key?: string; tokenAddress?: string } {
  const parsed: { key?: string; tokenAddress?: string } = {};
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    const value = args[index + 1];
    if ((flag !== "--key" && flag !== "--token") || !value || value.startsWith("--")) throw new Error(USAGE);
    if (flag === "--key") {
      if (parsed.key !== undefined) throw new Error("--key may be supplied only once");
      parsed.key = value;
    } else {
      if (parsed.tokenAddress !== undefined) throw new Error("--token may be supplied only once");
      if (!/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value)) {
        throw new Error("--token requires one non-zero 20-byte hex address");
      }
      parsed.tokenAddress = value.toLowerCase();
    }
    index += 1;
  }
  return parsed;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "list" && args.length === 0) {
    assertRuntimeDatabaseReady();
    const runs = listResearchAgentRuns();
    if (runs.length === 0) {
      console.log("No research-agent runs recorded.");
      return;
    }
    for (const run of runs) {
      const lanes = run.lanes.map((lane) => `${lane.lane}:${lane.status}/${lane.verdict}`).join(", ") || "no lanes";
      console.log(`${run.startedAt} ${run.id} ${run.status} ${lanes}`);
    }
    return;
  }

  if (command === "once") {
    const options = parseOnceOptions(args);
    assertRuntimeDatabaseReady();
    // A stable UTC daily key makes accidental same-day reruns idempotent.
    const key = options.key ?? `research:${new Date().toISOString().slice(0, 10)}`;
    const run = await runResearchAgent(key, { tokenAddress: options.tokenAddress });
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  throw new Error(USAGE);
}

main().catch((error: unknown) => {
  console.error("research agent:", safeErrorMessage(error));
  process.exitCode = 1;
});
