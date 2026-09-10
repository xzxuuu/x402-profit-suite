import { writeFileSync, mkdirSync } from "node:fs";
import { ENV, NETWORKS, PRICES } from "../config.js";

// Generates Bazaar/Agentic.Market listing metadata for manual submission +
// auto-indexing (CDP facilitator indexes routes with descriptions automatically).
const baseUrl = process.env.PUBLIC_BASE_URL ?? "https://YOUR-HOST/api";
const doc = {
  name: "profit-suite micro-APIs",
  description: "Pay-per-call utilities: URL summarizer, GitHub stats, crypto signal pack. No accounts, USDC via x402.",
  env: ENV,
  networks: NETWORKS,
  endpoints: [
    { path: "/api/summarize?url=", price: PRICES["GET /api/summarize"], example: `${baseUrl}/summarize?url=https://example.com` },
    { path: "/api/github-stats?repo=owner/name", price: PRICES["GET /api/github-stats"], example: `${baseUrl}/github-stats?repo=coinbase/x402` },
    { path: "/api/signal-pack?assets=bitcoin,ethereum", price: PRICES["GET /api/signal-pack"], example: `${baseUrl}/signal-pack?assets=bitcoin,ethereum` },
    { path: "/api/readme-audit?repo=owner/name", price: PRICES["GET /api/readme-audit"], example: `${baseUrl}/readme-audit?repo=coinbase/x402` },
    { path: "POST /api/summarize-batch {urls:[...]}", price: PRICES["POST /api/summarize-batch"], example: `${baseUrl}/summarize-batch` },
  ],
  submit: [
    "1. Deploy server with PUBLIC_BASE_URL set, X402_ENV=production, real X402_PAY_TO",
    "2. Verify 402: curl -i $PUBLIC_BASE_URL/summarize?url=https://example.com (expect 402)",
    "3. CDP facilitator auto-indexes to Bazaar; confirm on x402-bazaar.com + x402scan.com",
    "4. List on Agentic.Market / Agent Bazaar / proxy402 with the endpoints above",
  ],
};
mkdirSync("dist", { recursive: true });
writeFileSync("bazaar.json", JSON.stringify(doc, null, 2));
console.log("wrote bazaar.json — set PUBLIC_BASE_URL and re-run for final URLs");
console.log(JSON.stringify(doc, null, 2));
