import { approvalFor, approveProposal, expireProposals, getProposal, listProposals, rejectProposal } from "./kernel/proposals.js";
import { executeLocalProposal } from "./kernel/artifacts.js";
import { assertRuntimeDatabaseReady } from "./kernel/database.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const [command, id, ...rest] = process.argv.slice(2);
const reasonIndex = rest.indexOf("--reason");
const reason = reasonIndex >= 0 ? rest[reasonIndex + 1] ?? "" : "";
const status = rest.find((value) => !value.startsWith("--"));

try {
  assertRuntimeDatabaseReady();
  if (command === "list") {
    const rows = listProposals(status as any);
    for (const proposal of rows) {
      console.log(`${proposal.status.toUpperCase()} ${proposal.id} unit=${proposal.unitId} action=${proposal.actionType} risk=${proposal.riskClass} expires=${proposal.expiresAt}`);
    }
    if (!rows.length) console.log("(no proposals)");
  } else if (command === "show") {
    if (!id) throw new Error("usage: show <proposal-id>");
    const proposal = getProposal(id);
    if (!proposal) throw new Error(`proposal not found: ${id}`);
    console.log(JSON.stringify({ ...proposal, approval: approvalFor(id) ?? null }, null, 2));
  } else if (command === "approve") {
    if (!id) throw new Error("usage: approve <proposal-id> [--reason <text>]");
    const proposal = approveProposal(id, "owner", reason || "approved by owner");
    console.log(`approved ${proposal.id} hash=${proposal.proposalHash}`);
  } else if (command === "reject") {
    if (!id) throw new Error("usage: reject <proposal-id> --reason <text>");
    const proposal = rejectProposal(id, "owner", reason || "rejected by owner");
    console.log(`rejected ${proposal.id}`);
  } else if (command === "execute") {
    if (!id) throw new Error("usage: execute <proposal-id>");
    const proposal = getProposal(id);
    if (!proposal) throw new Error(`proposal not found: ${id}`);
    const result = await executeLocalProposal(id, "owner", proposal.proposalHash, `execution:${id}`);
    console.log(JSON.stringify(result));
  } else if (command === "expire") {
    if (id || rest.length) throw new Error("usage: expire");
    console.log(`expired=${expireProposals()}`);
  } else {
    console.log("usage: npm run proposals -- list [status] | show <id> | approve <id> [--reason text] | reject <id> --reason text | execute <id> | expire");
  }
} catch (error) {
  console.error("proposal command failed:", safeErrorMessage(error));
  process.exit(1);
}
