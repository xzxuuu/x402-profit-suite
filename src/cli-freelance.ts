import { amountToMicros } from "./kernel/legacy.js";
import { createFreelanceJob, listFreelanceJobs, reconcileFreelancePayment, setFreelanceReviewStatus, transitionFreelanceJob } from "./kernel/jobs.js";
import type { FreelanceJob } from "./kernel/types.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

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
  } else if (command === "list") {
    const status = args[0] as FreelanceJob["status"] | undefined;
    for (const job of listFreelanceJobs(status)) console.log(`${job.status.toUpperCase()} ${job.id} ${job.platform} ${job.title} amountAtomic=${job.amountMicros}`);
  } else {
    console.log("usage: npm run freelance -- add ... | transition <id> <status> [payment-ref] | review <id> <status> | reconcile <id> <payment-ref> | list [status]");
  }
} catch (error) {
  console.error("freelance command failed:", safeErrorMessage(error));
  process.exit(1);
}
