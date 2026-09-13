import { assertAuthorizedTarget, listSecurityTargets, registerSecurityTarget, setSecurityTargetStatus } from "./kernel/security.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const [command, ...args] = process.argv.slice(2);

try {
  if (command === "register") {
    const [id, program, owner, inScopeCsv, outScopeCsv, methodsCsv, rate, disclosureChannel, evidence, expiresAt] = args;
    if (!id || !program || !owner || !inScopeCsv || !methodsCsv || !rate || !disclosureChannel || !evidence || !expiresAt) throw new Error("usage: register <id> <program> <owner> <in-scope-csv> <out-of-scope-csv> <methods-csv> <rate-per-minute> <disclosure-channel> <authorization-evidence> <expires-iso>");
    const target = registerSecurityTarget({ id, program, owner, inScope: inScopeCsv.split(",").filter(Boolean), outOfScope: (outScopeCsv ?? "").split(",").filter(Boolean), allowedMethods: methodsCsv.split(",").filter(Boolean), rateLimitPerMinute: Number(rate), disclosureChannel, authorizationEvidence: evidence, authorizationExpiresAt: expiresAt });
    console.log(`registered ${target.id} status=${target.status} expires=${target.authorizationExpiresAt}`);
  } else if (command === "check") {
    const [id, scope, method] = args;
    if (!id || !scope || !method) throw new Error("usage: check <target-id> <exact-scope> <method>");
    const target = assertAuthorizedTarget(id, scope, method);
    console.log(`authorized target=${target.id} scope=${scope} method=${method}`);
  } else if (command === "pause" || command === "activate") {
    const id = args[0];
    if (!id) throw new Error(`usage: ${command} <target-id>`);
    const target = setSecurityTargetStatus(id, command === "pause" ? "paused" : "active");
    console.log(`${target.status} ${target.id}`);
  } else if (command === "list") {
    for (const target of listSecurityTargets(args[0] as any)) console.log(`${target.status.toUpperCase()} ${target.id} ${target.program} expires=${target.authorizationExpiresAt}`);
  } else {
    console.log("usage: npm run security -- register ... | check <id> <scope> <method> | pause|activate <id> | list [status]");
  }
} catch (error) {
  console.error("security command failed:", safeErrorMessage(error));
  process.exit(1);
}
