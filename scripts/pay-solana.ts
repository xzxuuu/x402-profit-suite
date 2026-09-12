import "dotenv/config";
import bs58 from "bs58";
import {
  Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction,
  ComputeBudgetProgram, TransactionInstruction,
} from "@solana/web3.js";
import { getAssociatedTokenAddress, createTransferCheckedInstruction, getMint } from "@solana/spl-token";

// Official-stack Solana buyer self-test. RUN LOCALLY ONLY — key never leaves your machine.
// Usage: SOL_PAYER_KEY=<base58-secret-or-json-array> npx tsx scripts/pay-solana.ts "<url>" [--devnet]
// Mirrors the official @x402/svm exact client: transferChecked + memo + facilitator
// feePayer, v0 message, partial payer signature, wire tx as payload. Facilitator submits.
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

function loadKeypair(): Keypair {
  const raw = (process.env.SOL_PAYER_KEY ?? "").trim();
  if (!raw) throw new Error("Set SOL_PAYER_KEY (burner secret key, base58 or JSON array). Never share it.");
  if (raw.startsWith("[")) {
    const arr = JSON.parse(raw) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(arr));
  }
  const bytes = bs58.decode(raw.replace(/^["']|["']$/g, ""));
  if (bytes.length === 64) return Keypair.fromSecretKey(bytes);
  if (bytes.length === 32) return Keypair.fromSeed(bytes);
  throw new Error(`SOL_PAYER_KEY decoded to ${bytes.length} bytes (want 64-secret or 32-seed)`);
}

async function main() {
  const url = process.argv[2];
  if (!url) throw new Error('Usage: SOL_PAYER_KEY=... npx tsx scripts/pay-solana.ts "<url>" [--devnet]');
  const dev = process.argv.includes("--devnet");
  const rpcUrl = dev ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com";
  const kp = loadKeypair();
  console.log("paying from", kp.publicKey.toBase58(), dev ? "(devnet)" : "(mainnet)");

  const r402 = await fetch(url, { headers: { Accept: "application/json" } });
  if (r402.status !== 402) throw new Error(`expected 402, got ${r402.status}`);
  const pr: any = JSON.parse(Buffer.from(r402.headers.get("PAYMENT-REQUIRED") as string, "base64").toString("utf8"));
  const req = (pr.accepts as any[]).find((a) => a.scheme === "exact" && String(a.network).startsWith("solana:"));
  if (!req) throw new Error("no Solana accept entry");
  if (dev !== req.network.includes("devnet") && dev !== req.network.includes("EtWTRABZaYq6iMfeYKouRu166VU2xqa1")) {
    console.log(`warn: requirement network is ${req.network}`);
  }

  const conn = new Connection(rpcUrl, "confirmed");
  const mint = new PublicKey(req.asset);
  const dest = new PublicKey(req.payTo);
  const { decimals } = await getMint(conn, mint);
  const srcAta = await getAssociatedTokenAddress(mint, kp.publicKey);
  const dstAta = await getAssociatedTokenAddress(mint, dest);
  if (!(await conn.getAccountInfo(dstAta))) {
    throw new Error(`seller USDC account missing (${dstAta.toBase58()}) — operator must provision it first`);
  }
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const memoData = req.extra?.memo ? new TextEncoder().encode(req.extra.memo) : new TextEncoder().encode(nonce);
  if (memoData.byteLength > 256) throw new Error("seller memo too long");
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 20000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }),
    createTransferCheckedInstruction(srcAta, mint, dstAta, kp.publicKey, BigInt(req.amount), decimals),
    new TransactionInstruction({ keys: [], programId: MEMO_PROGRAM, data: memoData }),
  ];
  const { blockhash } = await conn.getLatestBlockhash();
  const msg = new TransactionMessage({
    payerKey: new PublicKey(req.extra.feePayer),
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([kp]); // partial: payer only; facilitator co-signs as feePayer at settle
  const wire = Buffer.from(tx.serialize()).toString("base64");
  const envelope = { x402Version: pr.x402Version, payload: { transaction: wire }, extensions: pr.extensions || {}, resource: pr.resource, accepted: req };
  const r = await fetch(url, {
    headers: { Accept: "application/json", "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(envelope)).toString("base64") },
  });
  console.log("HTTP", r.status);
  console.log((await r.text()).slice(0, 500));
}

main().catch((e) => {
  console.error("pay-solana error:", (e as Error).message);
  process.exit(1);
});
