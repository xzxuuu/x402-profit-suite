// Legacy upstream buyer worker. It is intentionally dry-run only: the old
// CDP path had no fixed $0.10 cap or exact-network policy. Real purchases must
// use the guarded official paytest/paysol commands.
import { safeErrorMessage } from "./kernel/log-safe.js";

const SPEND = process.argv.includes("--spend");

async function main() {
  if (SPEND) {
    throw new Error("legacy buyer spending is disabled; use paytest or paysol with --network and the required spend confirmations");
  }
  const urls = (process.env.BAZAAR_URLS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  console.log(`[buyer] legacy worker is dry-run only urls=${urls.length}`);
  if (urls.length === 0) {
    console.log("[buyer] export BAZAAR_URLS to list upstream URLs. Exiting (nothing to buy).");
    return;
  }
  for (const url of urls) {
    // Log/store host+path only: configured URLs could carry userinfo/query (Codex #9)
    const safe = (() => {
      try {
        const u = new URL(url);
        return `${u.host}${u.pathname}`;
      } catch {
        return "(unparseable-url)";
      }
    })();
    console.log(`[buyer] DRY-RUN configured upstream ${safe}; use paytest/paysol for an explicitly guarded payment`);
  }
}

main().catch((e) => {
  console.error(safeErrorMessage(e));
  process.exit(1);
});
