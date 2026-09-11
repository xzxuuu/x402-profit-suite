import "dotenv/config";
import { createCdpFacilitatorClient } from "@coinbase/cdp-sdk/x402";

// Harmless auth probe: /supported is a GET that carries CDP JWT auth.
// Valid key -> OK. Wrong key type/revoked -> 401/403. Prints only status class.
const f: any = (createCdpFacilitatorClient as any)();
try {
  const res = await f.getSupported();
  const kinds = res?.kinds?.length ?? res?.supported?.length ?? "?";
  console.log("FACILITATOR_AUTH_OK kinds=" + kinds);
} catch (e: any) {
  const msg = String(e?.message ?? e).slice(0, 400);
  console.log("FACILITATOR_AUTH_FAIL " + msg);
  const status = msg.match(/\b(401|403|404)\b/)?.[1];
  if (status) console.log("HTTP_STATUS=" + status);
}
