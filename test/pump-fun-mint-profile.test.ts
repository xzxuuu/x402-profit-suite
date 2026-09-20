import test from "node:test";
import assert from "node:assert/strict";
import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import {
  profilePumpFunMint,
  pumpFunMintProfileRpc,
  PUMP_FUN_MINT_PROFILE,
} from "../src/research/pump-fun-mint-profile.js";

const MINT = "So11111111111111111111111111111111111111112";
const AUTHORITY = "Vote111111111111111111111111111111111111111";
const PUMP = PUMP_FUN_MINT_PROFILE.pumpProgramId;
const TOKEN = PUMP_FUN_MINT_PROFILE.tokenProgramId;
const encoder = getAddressEncoder();

async function curveAddress(mint = MINT) {
  const [result] = await getProgramDerivedAddress({
    programAddress: address(PUMP),
    seeds: ["bonding-curve", encoder.encode(address(mint))],
  });
  return result;
}

function mintBytes() {
  const bytes = Buffer.alloc(82);
  bytes.writeBigUInt64LE(987654321n, 36);
  bytes[44] = 6;
  bytes[45] = 1;
  bytes.writeUInt32LE(1, 46);
  Buffer.from(encoder.encode(address(AUTHORITY))).copy(bytes, 50);
  return bytes;
}

function curveBytes(complete = false) {
  const bytes = Buffer.alloc(125);
  Buffer.from(PUMP_FUN_MINT_PROFILE.curveDiscriminator).copy(bytes, 0);
  bytes.writeBigUInt64LE(1000n, 8);
  bytes.writeBigUInt64LE(2000n, 16);
  bytes.writeBigUInt64LE(3000n, 24);
  bytes.writeBigUInt64LE(4000n, 32);
  bytes.writeBigUInt64LE(5_000_000n, 40);
  bytes[48] = complete ? 1 : 0;
  bytes[81] = 0; // is_mayhem_mode
  bytes[82] = 0; // is_cashback_coin
  Buffer.from(encoder.encode(address(AUTHORITY))).copy(bytes, 83);
  return bytes;
}

function account(owner: string, bytes: Buffer) {
  return { executable: false, lamports: 1_000_000, owner, data: [bytes.toString("base64"), "base64"] };
}

function result(mintValue: unknown, curveValue: unknown, slot = 345_678) {
  return { context: { slot }, value: [mintValue, curveValue] };
}

test("profiles an exact SPL mint and its Pump curve together at finalized context", async () => {
  const profile = await profilePumpFunMint(MINT, {
    now: () => new Date("2026-09-21T09:00:00.000Z"),
    rpc: async (method, params) => {
      assert.equal(method, "getMultipleAccounts");
      assert.deepEqual(params, [[MINT, await curveAddress()], { commitment: "finalized", encoding: "base64" }]);
      return result(account(TOKEN, mintBytes()), account(PUMP, curveBytes()));
    },
  });
  assert.equal(profile.pumpStatus, "confirmed_open_curve");
  assert.equal(profile.contextSlot, 345_678);
  assert.equal(profile.mint, MINT);
  assert.equal(profile.bondingCurveAddress, await curveAddress());
  assert.equal(profile.mintAccount.status, "observed");
  assert.ok(profile.mintAccount.fields.decimals.status === "observed");
  assert.ok(profile.mintAccount.fields.supplyAtomic.status === "observed");
  assert.ok(profile.mintAccount.fields.freezeAuthority.status === "observed");
  assert.equal(profile.mintAccount.fields.decimals.value, 6);
  assert.equal(profile.mintAccount.fields.supplyAtomic.value, "987654321");
  assert.equal(profile.mintAccount.fields.freezeAuthority.value, AUTHORITY);
  assert.equal(profile.bondingCurve.status, "observed");
  assert.ok(profile.bondingCurve.complete.status === "observed");
  assert.ok(profile.bondingCurve.quoteMint.status === "observed");
  assert.equal(profile.bondingCurve.complete.value, false);
  assert.equal(profile.bondingCurve.quoteMint.value, AUTHORITY);
  assert.deepEqual(profile.bondingCurve.reservesAtomic, {
    status: "observed",
    value: { virtualToken: "1000", virtualQuote: "2000", realToken: "3000", realQuote: "4000", tokenSupply: "5000000" },
  });
  assert.match(profile.mintAccount.sha256 ?? "", /^[a-f0-9]{64}$/);
  assert.match(profile.bondingCurve.sha256 ?? "", /^[a-f0-9]{64}$/);
  assert.equal(profile.decoder.version, "pump-bonding-curve-stable-prefix-v1");
  assert.equal(profile.commitment, "finalized");
});

test("complete curves suppress stale reserve display and do not infer migration", async () => {
  const profile = await profilePumpFunMint(MINT, {
    rpc: async () => result(account(TOKEN, mintBytes()), account(PUMP, curveBytes(true))),
  });
  assert.equal(profile.pumpStatus, "confirmed_complete_curve");
  assert.ok(profile.bondingCurve.complete.status === "observed");
  assert.equal(profile.bondingCurve.complete.value, true);
  assert.equal(profile.bondingCurve.reservesAtomic, null);
  assert.match(profile.bondingCurve.reason ?? "", /migration and post-graduation pool state were not checked/);
  assert.match(profile.limitations.join(" "), /does not prove migration/);
});

test("unsupported owners, account absence, and unknown discriminator stay unconfirmed", async () => {
  const unrecognizedMint = await profilePumpFunMint(MINT, {
    rpc: async () => result(account("11111111111111111111111111111111", mintBytes()), account(PUMP, curveBytes())),
  });
  assert.equal(unrecognizedMint.mintAccount.status, "unrecognized");
  assert.equal(unrecognizedMint.pumpStatus, "not_confirmed");
  assert.equal(unrecognizedMint.bondingCurve.status, "observed");

  const unknownCurve = curveBytes();
  unknownCurve[0] ^= 1;
  const mismatch = await profilePumpFunMint(MINT, {
    rpc: async () => result(account(TOKEN, mintBytes()), account(PUMP, unknownCurve)),
  });
  assert.equal(mismatch.bondingCurve.status, "unrecognized");
  assert.equal(mismatch.pumpStatus, "not_confirmed");

  const missing = await profilePumpFunMint(MINT, { rpc: async () => result(null, null) });
  assert.equal(missing.mintAccount.status, "not_found");
  assert.equal(missing.bondingCurve.status, "not_found");
  assert.equal(missing.pumpStatus, "not_confirmed");
});

test("Token-2022 extensions are recorded as present but not decoded", async () => {
  const extendedMint = Buffer.concat([mintBytes(), Buffer.from([1, 2, 3, 4])]);
  const profile = await profilePumpFunMint(MINT, {
    rpc: async () => result(account(PUMP_FUN_MINT_PROFILE.token2022ProgramId, extendedMint), account(PUMP, curveBytes())),
  });
  assert.equal(profile.mintAccount.tokenProgram, "token-2022");
  assert.equal(profile.mintAccount.extensions, "present_unparsed");
  assert.match(profile.mintAccount.reason ?? "", /extensions.*not decoded/);
});

test("rejects malformed mint inputs and malformed finalized RPC envelopes", async () => {
  for (const value of ["", "0x1111111111111111111111111111111111111111", "11111111111111111111111111111111"]) {
    await assert.rejects(profilePumpFunMint(value, { rpc: async () => result(null, null) }), /non-zero 32-byte Solana address|valid Solana address/);
  }
  await assert.rejects(profilePumpFunMint(MINT, { rpc: async () => ({ context: { slot: 0 }, value: [null, null] }) }), /malformed or exceeded/);
  await assert.rejects(profilePumpFunMint(MINT, { rpc: async () => ({ context: { slot: 1 }, value: [account(TOKEN, mintBytes()), null, null] }) }), /malformed or exceeded/);
  await assert.rejects(profilePumpFunMint(MINT, { rpc: async () => result({ ...account(TOKEN, mintBytes()), data: ["%%%", "base64"] }, null) }), /malformed or exceeded/);
});

test("fixed Solana RPC accepts only bounded finalized read requests and refuses redirects", async () => {
  const pda = await curveAddress();
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const response = new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: result(null, null) }), { status: 200 });
  const value = await pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, pda], { commitment: "finalized", encoding: "base64" }], async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return response;
  });
  assert.deepEqual(value, result(null, null));
  assert.equal(requestUrl, PUMP_FUN_MINT_PROFILE.rpcUrl);
  assert.equal(requestInit?.method, "POST");
  assert.equal(requestInit?.redirect, "error");
  assert.equal(JSON.parse(String(requestInit?.body)).method, "getMultipleAccounts");

  await assert.rejects(pumpFunMintProfileRpc("sendTransaction" as never, []), /not allowed/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, AUTHORITY], { commitment: "finalized", encoding: "base64" }]), /exact mint and its derived Pump curve/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT], { commitment: "finalized", encoding: "base64" }]), /not allowed/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, pda], { commitment: "processed", encoding: "base64" }]), /not allowed/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, pda], { commitment: "finalized", encoding: "base64", filters: [] }]), /not allowed/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, pda], { commitment: "finalized", encoding: "base64" }], async () => new Response("", { status: 302 })), /RPC call failed/);
  await assert.rejects(pumpFunMintProfileRpc("getMultipleAccounts", [[MINT, pda], { commitment: "finalized", encoding: "base64" }], async () => new Response("bad json")), /malformed or exceeded/);
});
