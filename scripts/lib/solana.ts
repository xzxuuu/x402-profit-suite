import {
  address,
  createKeyPairSignerFromBytes,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  devnet,
  mainnet,
} from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  fetchMint,
  findAssociatedTokenPda,
} from "@solana-program/token-2022";
import type { TransactionSigner } from "@solana/kit";
import type { PaymentRequirements } from "@x402/core/types";
import bs58 from "bs58";
import type { NetworkProfile } from "./payment-policy.js";
import { loadSecretEnvForSpend, secretEnv } from "./env.js";

function decodeSecret(raw: string): Uint8Array {
  if (raw.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("SOL_PAYER_KEY JSON array is invalid");
    }
    if (!Array.isArray(parsed) || (parsed.length !== 32 && parsed.length !== 64) || !parsed.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new Error("SOL_PAYER_KEY JSON array must contain byte values");
    }
    return Uint8Array.from(parsed as number[]);
  }
  if (raw.length > 200) throw new Error("SOL_PAYER_KEY is too long");
  try {
    return bs58.decode(raw.replace(/^['"]|['"]$/g, ""));
  } catch {
    throw new Error("SOL_PAYER_KEY must be base58 or a JSON byte array");
  }
}

export async function loadSolanaSigner(): Promise<TransactionSigner> {
  loadSecretEnvForSpend();
  const raw = secretEnv("SOL_PAYER_KEY");
  if (!raw) throw new Error("SOL_PAYER_KEY is required only when --spend is set");
  const bytes = decodeSecret(raw);
  if (bytes.length === 32) return createKeyPairSignerFromPrivateKeyBytes(bytes, false);
  if (bytes.length === 64) return createKeyPairSignerFromBytes(bytes, false);
  throw new Error("SOL_PAYER_KEY must decode to 32 seed bytes or 64 secret-key bytes");
}

export async function assertDestinationAtaExists(profile: NetworkProfile, requirement: PaymentRequirements): Promise<void> {
  if (profile.rail !== "solana") return;
  const rpc = createSolanaRpc(profile.mainnet ? mainnet(profile.rpcUrl!) : devnet(profile.rpcUrl!));
  const mintAddress = address(requirement.asset);
  const ownerAddress = address(requirement.payTo);
  const mint = await fetchMint(rpc, mintAddress);
  const tokenProgram = mint.programAddress;
  if (tokenProgram.toString() !== TOKEN_PROGRAM_ADDRESS.toString() && tokenProgram.toString() !== TOKEN_2022_PROGRAM_ADDRESS.toString()) {
    throw new Error("Solana asset is not owned by a supported token program");
  }
  if (mint.data.decimals !== 6) throw new Error("Solana asset does not use six-decimal USDC precision");
  const [destinationAta] = await findAssociatedTokenPda({
    mint: mintAddress,
    owner: ownerAddress,
    tokenProgram,
  });
  // Token accounts are 165 bytes, so Solana RPC rejects the default base58
  // encoding for an existing account. Base64 is read-only and matches the
  // encoding expected by the official SVM stack.
  const account = await rpc.getAccountInfo(destinationAta, { encoding: "base64" }).send();
  if (!account.value) throw new Error("seller Solana USDC account is not provisioned; refusing to sign");
}
