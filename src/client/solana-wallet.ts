import {
  COMPUTE_BUDGET_PROGRAM_ADDRESS,
  LIGHTHOUSE_PROGRAM_ADDRESS,
  MAX_COMPUTE_UNIT_PRICE_MICROLAMPORTS,
  MEMO_PROGRAM_ADDRESS,
} from "@x402/svm";
import { PublicKey, type VersionedMessage } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";

export type SolanaMessageShape = {
  version: string | number;
  header: {
    numRequiredSignatures: number;
    numReadonlySignedAccounts: number;
    numReadonlyUnsignedAccounts: number;
  };
  recentBlockhash: string;
  staticAccountKeys: readonly PublicKey[];
  compiledInstructions: readonly {
    programIdIndex: number;
    accountKeyIndexes: readonly number[];
    data: Uint8Array;
  }[];
  addressTableLookups?: readonly {
    accountKey: PublicKey;
    writableIndexes: readonly number[];
    readonlyIndexes: readonly number[];
  }[];
};

const SOLANA_COMPUTE_BUDGET_PROGRAM = new PublicKey(COMPUTE_BUDGET_PROGRAM_ADDRESS);
const SOLANA_LIGHTHOUSE_PROGRAM = new PublicKey(LIGHTHOUSE_PROGRAM_ADDRESS);
const SOLANA_MEMO_PROGRAM = new PublicKey(MEMO_PROGRAM_ADDRESS);

function fail(reason: string): never {
  throw new Error(`wallet changed the Solana transaction while signing (${reason})`);
}

function shape(message: VersionedMessage): SolanaMessageShape {
  return message as SolanaMessageShape;
}

function programId(message: SolanaMessageShape, instruction: SolanaMessageShape["compiledInstructions"][number]): PublicKey | undefined {
  return message.staticAccountKeys[instruction.programIdIndex];
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

function sameNumbers(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameCompiledInstruction(
  leftMessage: SolanaMessageShape,
  left: SolanaMessageShape["compiledInstructions"][number],
  rightMessage: SolanaMessageShape,
  right: SolanaMessageShape["compiledInstructions"][number],
): boolean {
  const leftProgram = programId(leftMessage, left);
  const rightProgram = programId(rightMessage, right);
  if (!leftProgram || !rightProgram || !leftProgram.equals(rightProgram)) return false;
  if (left.accountKeyIndexes.length !== right.accountKeyIndexes.length ||
      left.accountKeyIndexes.some((index, position) => {
        const leftKey = leftMessage.staticAccountKeys[index];
        const rightKey = rightMessage.staticAccountKeys[right.accountKeyIndexes[position]!];
        return !leftKey || !rightKey || !leftKey.equals(rightKey);
      })) {
    return false;
  }
  return sameBytes(left.data, right.data);
}

function sameInstructionAccounts(
  leftMessage: SolanaMessageShape,
  left: SolanaMessageShape["compiledInstructions"][number],
  rightMessage: SolanaMessageShape,
  right: SolanaMessageShape["compiledInstructions"][number],
): boolean {
  return left.accountKeyIndexes.length === right.accountKeyIndexes.length &&
    left.accountKeyIndexes.every((index, position) => {
      const leftKey = leftMessage.staticAccountKeys[index];
      const rightKey = rightMessage.staticAccountKeys[right.accountKeyIndexes[position]!];
      return leftKey !== undefined && rightKey !== undefined && leftKey.equals(rightKey);
    });
}

function isProgram(message: SolanaMessageShape, instruction: SolanaMessageShape["compiledInstructions"][number], expected: PublicKey): boolean {
  return programId(message, instruction)?.equals(expected) ?? false;
}

function isTokenProgram(message: SolanaMessageShape, instruction: SolanaMessageShape["compiledInstructions"][number]): boolean {
  const program = programId(message, instruction);
  return program?.equals(TOKEN_PROGRAM_ID) === true || program?.equals(TOKEN_2022_PROGRAM_ID) === true;
}

function publicProgramFingerprint(program: PublicKey | undefined): string {
  if (!program) return "invalid";
  const encoded = program.toBase58();
  return `${encoded.slice(0, 6)}_${encoded.slice(-6)}`;
}

function isTransferChecked(message: SolanaMessageShape, instruction: SolanaMessageShape["compiledInstructions"][number]): boolean {
  return isTokenProgram(message, instruction) && instruction.data.length >= 10 && instruction.data[0] === 12;
}

function readU32Le(bytes: Uint8Array): number {
  return ((bytes[1] ?? 0) |
    ((bytes[2] ?? 0) << 8) |
    ((bytes[3] ?? 0) << 16) |
    ((bytes[4] ?? 0) << 24)) >>> 0;
}

function readU64Le(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let index = 8; index >= 1; index -= 1) value = (value << 8n) | BigInt(bytes[index] ?? 0);
  return value;
}

function assertInstructionIndexes(message: SolanaMessageShape): void {
  for (const instruction of message.compiledInstructions) {
    if (instruction.programIdIndex < 0 || instruction.programIdIndex >= message.staticAccountKeys.length) {
      fail("instruction_program");
    }
    if (instruction.accountKeyIndexes.some((index) => index < 0 || index >= message.staticAccountKeys.length)) {
      fail("instruction_accounts");
    }
  }
}

function assertComputeLayout(message: SolanaMessageShape, label: "original" | "wallet"): void {
  const [limit, price] = message.compiledInstructions;
  if (!limit || !price || !isProgram(message, limit, SOLANA_COMPUTE_BUDGET_PROGRAM) || !isProgram(message, price, SOLANA_COMPUTE_BUDGET_PROGRAM)) {
    fail(`${label}_compute_budget`);
  }
  if (limit.accountKeyIndexes.length !== 0 || price.accountKeyIndexes.length !== 0 || limit.data.length !== 5 || price.data.length !== 9 || limit.data[0] !== 2 || price.data[0] !== 3) {
    fail(`${label}_compute_budget`);
  }
  const computeUnits = readU32Le(limit.data);
  const microLamports = readU64Le(price.data);
  if (computeUnits <= 0 || computeUnits > 1_400_000 || microLamports > BigInt(MAX_COMPUTE_UNIT_PRICE_MICROLAMPORTS)) {
    fail(`${label}_compute_budget`);
  }
  if (message.compiledInstructions.slice(2).some((instruction) => isProgram(message, instruction, SOLANA_COMPUTE_BUDGET_PROGRAM))) {
    fail(`${label}_compute_budget`);
  }
}

function assertSignerLayout(before: SolanaMessageShape, after: SolanaMessageShape, payer: PublicKey): void {
  const required = before.header.numRequiredSignatures;
  if (!Number.isInteger(required) || required <= 0 || required > before.staticAccountKeys.length ||
      after.header.numRequiredSignatures !== required ||
      after.header.numReadonlySignedAccounts !== before.header.numReadonlySignedAccounts) {
    fail("header_signed");
  }
  if (after.staticAccountKeys.length < required) fail("account_keys");
  for (let index = 0; index < required; index += 1) {
    const beforeKey = before.staticAccountKeys[index];
    const afterKey = after.staticAccountKeys[index];
    if (!beforeKey || !afterKey || !beforeKey.equals(afterKey)) fail("account_keys");
  }
  const payerIndex = before.staticAccountKeys.findIndex((key, index) => index < required && key.equals(payer));
  if (payerIndex < 0 || !after.staticAccountKeys[payerIndex]?.equals(payer)) fail("payer_signer");
}

/**
 * Validate the narrowly defined message mutation Phantom performs for x402:
 * priority/compute-budget instructions may be replaced and one Lighthouse
 * instruction may be added. Phantom has used both a suffix placement and a
 * pre-payment placement for that instruction, so those two exact layouts are
 * allowlisted. Payment instructions are compared by public program/account
 * addresses and bytes, rather than by unstable numeric indexes.
 */
export function assertSafePhantomModification(
  beforeMessage: VersionedMessage,
  afterMessage: VersionedMessage,
  payer: PublicKey,
): void {
  const before = shape(beforeMessage);
  const after = shape(afterMessage);
  const beforeLookups = before.addressTableLookups ?? [];
  const afterLookups = after.addressTableLookups ?? [];

  if (before.version !== after.version) fail("version");
  if (before.recentBlockhash !== after.recentBlockhash) fail("recent_blockhash");
  if (beforeLookups.length !== 0 || afterLookups.length !== 0) fail("address_table_lookups");
  if (beforeLookups.length !== afterLookups.length) fail("address_table_lookups");
  for (let index = 0; index < beforeLookups.length; index += 1) {
    const left = beforeLookups[index]!;
    const right = afterLookups[index]!;
    if (!left.accountKey.equals(right.accountKey) || !sameNumbers(left.writableIndexes, right.writableIndexes) || !sameNumbers(left.readonlyIndexes, right.readonlyIndexes)) {
      fail("address_table_lookups");
    }
  }

  assertInstructionIndexes(before);
  assertInstructionIndexes(after);
  assertSignerLayout(before, after, payer);
  assertComputeLayout(before, "original");
  assertComputeLayout(after, "wallet");

  const beforeTransfer = before.compiledInstructions[2];
  const beforeMemo = before.compiledInstructions[3];
  if (before.compiledInstructions.length !== 4 || !beforeTransfer || !beforeMemo || !isTransferChecked(before, beforeTransfer) || !isProgram(before, beforeMemo, SOLANA_MEMO_PROGRAM)) fail("original_payment_layout");

  const afterTransfer = after.compiledInstructions[2];
  if (afterTransfer && isProgram(after, afterTransfer, SOLANA_LIGHTHOUSE_PROGRAM)) {
    // Some Phantom versions insert Lighthouse immediately before the payment
    // rather than appending it after the payment. Keep this compatibility
    // path exact: no other instruction may be present or move, and the
    // transfer and memo must remain byte-for-byte unchanged.
    if (after.compiledInstructions.length !== 5) fail("wallet_payment_layout");
    const shiftedTransfer = after.compiledInstructions[3];
    const shiftedMemo = after.compiledInstructions[4];
    if (!shiftedTransfer) fail("wallet_payment_missing");
    if (!isTokenProgram(after, shiftedTransfer)) fail(`wallet_payment_program_${publicProgramFingerprint(programId(after, shiftedTransfer))}`);
    if (shiftedTransfer.data.length < 10 || shiftedTransfer.data[0] !== 12) fail("wallet_payment_data_format");
    if (!sameCompiledInstruction(before, beforeTransfer, after, shiftedTransfer)) {
      if (!sameInstructionAccounts(before, beforeTransfer, after, shiftedTransfer)) fail("wallet_payment_accounts");
      fail("wallet_payment_data");
    }
    if (!shiftedMemo || !sameCompiledInstruction(before, beforeMemo, after, shiftedMemo)) fail("memo_instruction");
    return;
  }

  if (!afterTransfer) fail("wallet_payment_missing");
  if (!isTokenProgram(after, afterTransfer)) fail(`wallet_payment_program_${publicProgramFingerprint(programId(after, afterTransfer))}`);
  if (afterTransfer.data.length < 10 || afterTransfer.data[0] !== 12) fail("wallet_payment_data_format");
  if (!sameCompiledInstruction(before, beforeTransfer, after, afterTransfer)) {
    if (!sameInstructionAccounts(before, beforeTransfer, after, afterTransfer)) fail("wallet_payment_accounts");
    fail("wallet_payment_data");
  }

  const afterTail = after.compiledInstructions.slice(3);
  const memoIndex = afterTail.findIndex((instruction) => sameCompiledInstruction(before, beforeMemo, after, instruction));
  if (memoIndex < 0) fail("memo_instruction");
  const unmatched = afterTail.filter((_, index) => index !== memoIndex);
  if (unmatched.length !== 1 || !isProgram(after, unmatched[0]!, SOLANA_LIGHTHOUSE_PROGRAM)) {
    fail("optional_instruction");
  }
}
