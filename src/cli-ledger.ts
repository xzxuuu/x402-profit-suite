import "dotenv/config";
import { loadLedger, recordEarn, recordSpend, summary, unhalt } from "./ledger.js";
import { safeErrorMessage } from "./kernel/log-safe.js";

const [cmd, a, b, ...rest] = process.argv.slice(2);
try {
  if (cmd === "show") console.log(JSON.stringify({ ...summary(loadLedger()), detail: loadLedger() }, null, 2));
  else if (cmd === "spend") {
    const unit = rest.length > 1 ? rest.pop() as string : "holdco";
    const s = recordSpend(a as "ops" | "x402", Number(b), rest.join(" ") || "manual", unit);
    console.log("recorded. equity=", summary(s).equity);
  } else if (cmd === "earn") {
    const unit = rest.length > 1 ? rest.pop() as string : "holdco";
    const s = recordEarn(a as "seller" | "bounty" | "freelance", Number(b), rest.join(" ") || "manual", unit);
    console.log("recorded. equity=", summary(s).equity);
  } else if (cmd === "unhalt") console.log(unhalt());
  else console.log("usage: npm run ledger -- show | spend <ops|x402> <amt> <note> [unit] | earn <seller|bounty|freelance> <amt> <note> [unit] | unhalt");
} catch (e: any) {
  console.error("ledger error:", safeErrorMessage(e));
  process.exit(1);
}
