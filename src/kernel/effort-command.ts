import { EFFORT_CATEGORIES, type EffortCategory } from "./effort.js";
import { assertUnitId } from "./units.js";

export type EffortCommand =
  | {command: "summary"}
  | {command: "list"}
  | {command: "log"; unitId: string; minutes: number; workDate: string; category: EffortCategory; key: string}
  | {command: "void"; entryId: string; key: string};

export function parseEffortCommand(args: string[]): EffortCommand {
  if (args.length === 1 && args[0] === "summary") return {command: "summary"};
  if (args.length === 1 && args[0] === "list") return {command: "list"};
  if (args[0] === "void" && args.length === 6 && args[2] === "--key" && args[4] === "--write-mode" && args[5] === "--confirm") {
    const entryId = args[1], key = args[3];
    if (!/^effort-[0-9a-f-]{36}$/.test(entryId) || !/^[A-Za-z0-9:_-]{1,120}$/.test(key)) throw new Error("effort void identity is invalid");
    return {command: "void", entryId, key};
  }
  if (args[0] !== "log" || args.length < 5) throw new Error("usage: npm run effort -- summary | list | log <unit> <minutes> <YYYY-MM-DD> <category> --key <unique-key> --write-mode --confirm | void <entry-id> --key <unique-key> --write-mode --confirm");
  const unitId = args[1];
  const minutes = Number(args[2]);
  const workDate = args[3];
  const category = args[4] as EffortCategory;
  assertUnitId(unitId);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate) || !EFFORT_CATEGORIES.includes(category)) throw new Error("effort log identity, minutes, date, or category is invalid");
  const flags = args.slice(5);
  const keyIndex = flags.indexOf("--key");
  if (keyIndex < 0 || !flags[keyIndex + 1] || flags[keyIndex + 1].startsWith("--")) throw new Error("--key requires an idempotency key");
  const key = flags[keyIndex + 1];
  const expected = ["--key", key, "--write-mode", "--confirm"];
  if (flags.length !== expected.length || expected.some((value, index) => flags[index] !== value)) throw new Error("effort log requires --key <unique-key> --write-mode --confirm, in that order");
  if (!/^[A-Za-z0-9:_-]{1,120}$/.test(key)) throw new Error("effort idempotency key is invalid");
  return {command: "log", unitId, minutes, workDate, category, key};
}
