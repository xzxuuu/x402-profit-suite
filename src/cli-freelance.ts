import { amountToMicros } from "./kernel/legacy.js";
import { createFreelanceJob, listFreelanceJobs, reconcileFreelancePayment, setFreelanceArtifacts, setFreelanceReviewStatus, transitionFreelanceJob } from "./kernel/jobs.js";
import type { FreelanceJob } from "./kernel/types.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import { freelanceNext } from "./kernel/freelance-next.js";

const [command, ...args] = process.argv.slice(2);

try {
  if (command === "add") {
    const [platform, title, amount, scope, ...criteria] = args;
    if (!platform || !title || !amount || !scope || criteria.length === 0) throw new Error("usage: npm run freelance -- add <platform> <title> <amount-usdc> <scope> <acceptance-criterion>...");
    const job = createFreelanceJob({ platform, title, amountMicros: amountToMicros(Number(amount), "job amount"), currency: "USDC", scope, acceptanceCriteria: criteria });
    console.log(`created ${job.id} status=${job.status} amountAtomic=${job.amountMicros}`);
  } else if (command === "transition") {
    const id = args[0];
    const status = args[1] as FreelanceJob["status"];
    const paymentRef = args[2];
    if (!id || !status) throw new Error("usage: transition <job-id> <status> [public-payment-ref]");
    const job = transitionFreelanceJob(id, status, paymentRef ? { paymentRef } : {});
    console.log(`updated ${job.id} status=${job.status}`);
  } else if (command === "artifacts") {
    const [id, ...values] = args;
    const flags = values.filter(value => value.startsWith("--"));
    const refs = values.filter(value => !value.startsWith("--"));
    if (!id || !/^[A-Za-z0-9:_-]{1,120}$/.test(id) || flags.some(flag => !["--write-mode", "--confirm", "--clear"].includes(flag)) || new Set(flags).size !== flags.length) throw new Error("usage: artifacts <job-id> --write-mode --confirm <ref>... | --clear");
    if (!flags.includes("--write-mode") || !flags.includes("--confirm")) throw new Error("artifact changes require --write-mode and --confirm");
    if (flags.includes("--clear") ? refs.length !== 0 : refs.length === 0) throw new Error("supply artifact references or --clear, not both");
    if (refs.length > 50 || new Set(refs).size !== refs.length || refs.some(ref => !/^[A-Za-z0-9:_./-]{1,240}$/.test(ref))) throw new Error("artifact references must be valid, unique, and at most 50");
    const job = setFreelanceArtifacts(id, refs);
    console.log(`updated ${job.id} status=${job.status} review=${job.reviewStatus} artifacts=${job.artifactRefs.length}`);
  } else if (command === "review") {
    const id = args[0];
    const status = args[1] as FreelanceJob["reviewStatus"];
    if (!id || !status) throw new Error("usage: review <job-id> <pending|approved|changes_requested>");
    const job = setFreelanceReviewStatus(id, status);
    console.log(`review ${job.id} ${job.reviewStatus}`);
  } else if (command === "reconcile") {
    const id = args[0];
    const paymentRef = args[1];
    if (!id || !paymentRef) throw new Error("usage: reconcile <job-id> <public-payment-ref>");
    const job = reconcileFreelancePayment(id, paymentRef);
    console.log(`reconciled ${job.id} payment=${job.paymentRef}`);
  } else if (command === "next") {
    if (args.length !== 0) throw new Error("usage: npm run freelance -- next");
    const queue = freelanceNext(listFreelanceJobs());
    console.log("Operator suggestions only. Job amounts are not additional earnings; external actions require approval.");
    if (!queue.length) console.log("No open freelance jobs.");
    for (const job of queue) console.log(`${job.overdue ? "OVERDUE " : ""}${job.id} status=${job.status} due=${job.dueAt ?? "unset"} amountAtomic=${job.amountMicros} ${job.currency} next=${job.action}`);
  } else if (command === "list") {
    const status = args[0] as FreelanceJob["status"] | undefined;
    for (const job of listFreelanceJobs(status)) console.log(`${job.status.toUpperCase()} ${job.id} ${job.platform} ${job.title} amountAtomic=${job.amountMicros}`);
  } else {
    console.log("usage: npm run freelance -- add ... | transition <id> <status> [payment-ref] | artifacts <id> --write-mode --confirm <ref>... | review <id> <status> | reconcile <id> <payment-ref> | list [status] | next");
  }
} catch (error) {
  console.error("freelance command failed:", safeErrorMessage(error));
  process.exit(1);
}
