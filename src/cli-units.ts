import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { getUnitState, listUnitStates, setUnitStatus } from "./kernel/unit-state.js";
import type { UnitStatus } from "./kernel/types.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const STATUSES = new Set<UnitStatus>(["active", "incubating", "paused", "archived", "killed"]);
const args = process.argv.slice(2);

function usage(): never {
  throw new Error("usage: npm run units -- list | show <unit> | set <unit> <active|incubating|paused|archived|killed> --write-mode --confirm [--reason <text>]");
}

function hasFlag(flag: string): boolean {
  return args.includes(flag);
}

function parseReason(): string {
  const index = args.indexOf("--reason");
  if (index < 0) return "operator status change";
  const reason = args[index + 1];
  if (!reason || reason.startsWith("--")) throw new Error("--reason requires a value");
  return reason;
}

function assertKnownFlags(allowed: readonly string[]): void {
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (!value.startsWith("--")) continue;
    if (!allowed.includes(value)) throw new Error(`unknown option: ${value}`);
    if (value === "--reason") index += 1;
  }
}

function positionalArgs(): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--reason") {
      index += 1;
      continue;
    }
    if (!args[index].startsWith("--")) values.push(args[index]);
  }
  return values;
}

try {
  assertRuntimeDatabaseReady();
  const command = args[0];
  if (command === "list") {
    if (args.length !== 1) usage();
    for (const unit of listUnitStates()) console.log(`${unit.id} status=${unit.status} risk=${unit.defaultRisk} budgetMicros=${unit.budgetMicros}`);
  } else if (command === "show") {
    if (args.length !== 2) usage();
    const unit = getUnitState(args[1]);
    console.log(JSON.stringify(unit, null, 2));
  } else if (command === "set") {
    const positionals = positionalArgs();
    if (positionals.length !== 3 || positionals[0] !== "set" || !STATUSES.has(positionals[2] as UnitStatus)) usage();
    assertKnownFlags(["--write-mode", "--confirm", "--reason"]);
    if (!hasFlag("--write-mode")) throw new Error("unit status changes require --write-mode");
    if (!hasFlag("--confirm")) throw new Error("unit status changes require --confirm");
    const updated = setUnitStatus(positionals[1], positionals[2] as UnitStatus, parseReason());
    console.log(`updated ${updated.id} status=${updated.status}`);
  } else {
    usage();
  }
} catch (error) {
  console.error("unit command failed:", safeErrorMessage(error));
  process.exit(1);
}
