import type Database from "better-sqlite3";
import { openDatabaseReadOnly, assertRuntimeDatabaseReady } from "./kernel/database.js";
import { getResearchAgentRun, listResearchAgentRuns, runResearchAgent } from "./kernel/research-agent.js";
import { readResearchArtifact, type ExpectedResearchArtifact, type ResearchArtifactReaderOptions } from "./kernel/research-artifact-reader.js";
import { safeErrorMessage } from "./kernel/log-safe.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { address, getAddressEncoder } from "@solana/kit";

const USAGE = "usage: npm run research -- once [--key unique-key] [--token 0x<40 hex digits>] [--pump-mint <Solana address>] | list | show <run-id>";

const ARTIFACT_SCHEMAS = {
  crypto_reference_brief: "crypto-reference-v1",
  base_token_profile: "base-token-profile-v1",
  pump_fun_mint_profile: "pumpfun-mint-profile-v1",
  local_security_review: "local-security-review-v1",
} as const;
const ARTIFACT_SCHEMA_VERSIONS: Record<keyof typeof ARTIFACT_SCHEMAS, readonly string[]> = {
  crypto_reference_brief: ["crypto-reference-v1"],
  base_token_profile: ["base-token-profile-v1", "base-token-profile-v2", "base-token-profile-v3"],
  pump_fun_mint_profile: ["pumpfun-mint-profile-v1"],
  local_security_review: ["local-security-review-v1"],
};
const MAX_REPORT_BYTES = 512 * 1024;
const MAX_DISPLAY_FINDINGS = 200;

type ResearchArtifactReader = typeof readResearchArtifact;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedText(value: unknown, limit = 240): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/[\p{Cc}\p{Cf}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`).slice(0, limit);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function summarizeProfileField(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return { status: "unknown" };
  if (value.status === "known") {
    const fieldValue = value.value;
    const safeValue = typeof fieldValue === "string" ? boundedText(fieldValue) :
      typeof fieldValue === "number" || typeof fieldValue === "boolean" ? fieldValue : null;
    return { status: "known", value: safeValue };
  }
  if (value.status === "unknown") return { status: "unknown", reason: boundedText(value.reason, 120) };
  return { status: "unknown" };
}

type SlotSummary =
  | { status: "known"; slotValue: string; address: string | null }
  | { status: "unknown"; reason: string | null };

function summarizeEip1967Slot(value: unknown): SlotSummary {
  if (!isRecord(value)) return { status: "unknown", reason: null };
  if (value.status === "unknown") return { status: "unknown", reason: boundedText(value.reason, 120) };
  if (value.status !== "known" || !isRecord(value.value)) return { status: "unknown", reason: null };
  const slotValue = value.value.slotValue;
  const address = value.value.address;
  if (typeof slotValue !== "string" || !/^0x[0-9a-f]{64}$/i.test(slotValue) || !/^0{24}$/i.test(slotValue.slice(2, 26)) ||
    !(address === null || (typeof address === "string" && /^0x[0-9a-f]{40}$/i.test(address) && !/^0x0{40}$/i.test(address)))) {
    return { status: "unknown", reason: "invalid_slot_observation" };
  }
  const slotAddress = slotValue.slice(-40);
  const expectedAddress = /^0{40}$/.test(slotAddress) ? null : `0x${slotAddress}`;
  if ((address?.toLowerCase() ?? null) !== expectedAddress) return { status: "unknown", reason: "invalid_slot_observation" };
  return { status: "known", slotValue: slotValue.toLowerCase(), address: expectedAddress };
}

export function interpretEip1967Slots(implementationValue: unknown, beaconValue: unknown): string {
  const implementation = summarizeEip1967Slot(implementationValue);
  const beacon = summarizeEip1967Slot(beaconValue);
  if (implementation.status === "known" && implementation.address !== null) {
    if (beacon.status === "known" && beacon.address !== null) {
      return "Both implementation and beacon slots are populated. EIP-1967 considers the beacon slot only when the implementation slot is empty, so this is ambiguous or nonstandard; neither active proxy type nor implementation behavior is verified.";
    }
    return "The implementation slot contains a non-zero address. The beacon slot is not used for EIP-1967 interpretation when this slot is populated; target code and active behavior are not verified.";
  }
  if (implementation.status === "known" && beacon.status === "known") {
    if (beacon.address !== null) {
      return "The implementation slot is empty and the beacon slot contains a non-zero address, an EIP-1967 beacon candidate. The beacon's implementation() was not queried, so active logic is not verified.";
    }
    return "Both observed slots contain no non-zero address. This is not proof that the contract is not a proxy or has no other upgrade path.";
  }
  return "Proxy-slot evidence is incomplete or invalid; no proxy type is inferred.";
}

export function interpretEip1967AdminSlot(adminValue: unknown): string {
  const admin = summarizeEip1967Slot(adminValue);
  if (admin.status === "known" && admin.address !== null) {
    return "The EIP-1967-designated admin storage slot contains a non-zero address. This alone does not show that the contract uses it or that the address has authority; identity, control, and access rules are not verified.";
  }
  if (admin.status === "known") {
    return "The admin slot contains no non-zero address. This does not establish that the contract is non-upgradeable; other upgrade and control paths are not checked.";
  }
  return "Admin-slot evidence is incomplete or invalid; no upgrade authority is inferred.";
}

function summarizeArtifact(kind: keyof typeof ARTIFACT_SCHEMAS, document: unknown): Record<string, unknown> {
  if (!isRecord(document)) return { evidenceState: "unavailable" };

  if (kind === "crypto_reference_brief") {
    const assets = Array.isArray(document.assets) ? document.assets.slice(0, 3).flatMap((asset) => {
      if (!isRecord(asset) || !["bitcoin", "ethereum", "solana"].includes(String(asset.id))) return [];
      return [{
        id: asset.id,
        symbol: boundedText(asset.symbol, 12),
        state: ["observed", "missing", "invalid"].includes(String(asset.state)) ? asset.state : "unknown",
        usd: finiteNumber(asset.usd),
        change24hPct: finiteNumber(asset.change24hPct),
        change24hState: ["observed", "not_provided", "invalid"].includes(String(asset.change24hState)) ? asset.change24hState : "unknown",
      }];
    }) : [];
    const freshness = isRecord(document.freshness) ? {
      state: boundedText(document.freshness.state, 40),
      ageSeconds: finiteNumber(document.freshness.ageSeconds),
      maxObservationAgeSeconds: finiteNumber(document.freshness.maxObservationAgeSeconds),
      basis: boundedText(document.freshness.basis, 180),
    } : null;
    return {
      source: boundedText(document.source, 120),
      retrievedAt: boundedText(document.retrievedAt, 40),
      freshness,
      assets,
      priorObservation: isRecord(document.priorObservation) ? {
        state: boundedText(document.priorObservation.state, 40),
        ageSeconds: finiteNumber(document.priorObservation.ageSeconds),
        label: boundedText(document.priorObservation.label, 180),
      } : null,
      limitations: Array.isArray(document.limitations) ? document.limitations.slice(0, 8).flatMap((item) => {
        const text = boundedText(item, 200);
        return text === null ? [] : [text];
      }) : [],
      interpretation: "Descriptive reference data only; not a trading signal or return forecast.",
    };
  }

  if (kind === "base_token_profile") {
    const block = isRecord(document.block) ? document.block : {};
    const runtimeCode = isRecord(document.runtimeCode) ? document.runtimeCode : {};
    return {
      chainId: document.chainId === 8453 ? 8453 : null,
      address: typeof document.address === "string" && /^0x[0-9a-f]{40}$/i.test(document.address) ? document.address : null,
      observedAt: boundedText(document.observedAt, 40),
      block: {
        number: Number.isSafeInteger(block.number) ? block.number : null,
        hash: typeof block.hash === "string" && /^0x[0-9a-f]{64}$/i.test(block.hash) ? block.hash : null,
        timestamp: boundedText(block.timestamp, 40),
      },
      runtimeCode: {
        byteLength: Number.isSafeInteger(runtimeCode.byteLength) ? runtimeCode.byteLength : null,
        sha256: typeof runtimeCode.sha256 === "string" && /^[a-f0-9]{64}$/.test(runtimeCode.sha256) ? runtimeCode.sha256 : null,
      },
      fields: {
        name: summarizeProfileField(document.name),
        symbol: summarizeProfileField(document.symbol),
        decimals: summarizeProfileField(document.decimals),
        totalSupplyAtomic: summarizeProfileField(document.totalSupplyAtomic),
        owner: summarizeProfileField(document.owner),
        eip1967Implementation: summarizeEip1967Slot(document.eip1967Implementation),
        eip1967Beacon: summarizeEip1967Slot(document.eip1967Beacon),
        eip1967Admin: summarizeEip1967Slot(document.eip1967Admin),
      },
      proxySlotInterpretation: interpretEip1967Slots(document.eip1967Implementation, document.eip1967Beacon),
      adminSlotInterpretation: interpretEip1967AdminSlot(document.eip1967Admin),
      limitations: Array.isArray(document.limitations) ? document.limitations.slice(0, 8).flatMap((item) => {
        const text = boundedText(item, 200);
        return text === null ? [] : [text];
      }) : [],
      interpretation: "Descriptive on-chain metadata only; not a token safety or investment assessment.",
    };
  }

  if (kind === "pump_fun_mint_profile") {
    const mintAccount = isRecord(document.mintAccount) ? document.mintAccount : {};
    const mintFields = isRecord(mintAccount.fields) ? mintAccount.fields : {};
    const curve = isRecord(document.bondingCurve) ? document.bondingCurve : {};
    const quoteMint = isRecord(curve.quoteMint) && curve.quoteMint.status === "observed"
      ? { status: "observed", value: curve.quoteMint.value === null ? null : typeof curve.quoteMint.value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(curve.quoteMint.value) ? curve.quoteMint.value : null }
      : { status: "unknown", reason: isRecord(curve.quoteMint) ? boundedText(curve.quoteMint.reason, 120) : null };
    const complete = isRecord(curve.complete) && curve.complete.status === "observed" && typeof curve.complete.value === "boolean"
      ? { status: "observed", value: curve.complete.value }
      : { status: "unknown", reason: isRecord(curve.complete) ? boundedText(curve.complete.reason, 120) : null };
    const rawReserves = isRecord(curve.reservesAtomic) && curve.reservesAtomic.status === "observed" && isRecord(curve.reservesAtomic.value) ? curve.reservesAtomic.value : null;
    const reservesAtomic = rawReserves && ["virtualToken", "virtualQuote", "realToken", "realQuote", "tokenSupply"].every(key => typeof rawReserves[key] === "string" && /^\d{1,40}$/.test(rawReserves[key] as string))
      ? Object.fromEntries(["virtualToken", "virtualQuote", "realToken", "realQuote", "tokenSupply"].map(key => [key, rawReserves[key]]))
      : null;
    const safeStatus = (value: unknown) => ["observed", "not_found", "unrecognized"].includes(String(value)) ? value : "unknown";
    const safeField = (value: unknown, type: "string" | "number" | "boolean") => {
      if (!isRecord(value) || value.status !== "observed") return { status: "unknown", reason: isRecord(value) ? boundedText(value.reason, 120) : null };
      const fieldValue = value.value;
      if (fieldValue === null && type === "string") return { status: "observed", value: null };
      if (type === "string" && typeof fieldValue === "string" && (/^\d{1,40}$/.test(fieldValue) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(fieldValue))) return { status: "observed", value: boundedText(fieldValue, 44) };
      if (type === "number" && typeof fieldValue === "number" && Number.isSafeInteger(fieldValue) && fieldValue >= 0 && fieldValue <= 255) return { status: "observed", value: fieldValue };
      if (type === "boolean" && typeof fieldValue === "boolean") return { status: "observed", value: fieldValue };
      return { status: "unknown", reason: "invalid_value" };
    };
    const mint = typeof document.mint === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(document.mint) ? document.mint : null;
    const curveAddress = typeof document.bondingCurveAddress === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(document.bondingCurveAddress) ? document.bondingCurveAddress : null;
    const owner = (value: unknown) => typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ? value : null;
    const sha = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
    return {
      chain: document.chain === "solana-mainnet" ? "solana-mainnet" : null,
      commitment: document.commitment === "finalized" ? "finalized" : null,
      observedAt: boundedText(document.observedAt, 40),
      contextSlot: typeof document.contextSlot === "number" && Number.isSafeInteger(document.contextSlot) && document.contextSlot > 0 ? document.contextSlot : null,
      mint,
      pumpProgramId: owner(document.pumpProgramId),
      pumpStatus: ["confirmed_open_curve", "confirmed_complete_curve", "not_confirmed"].includes(String(document.pumpStatus)) ? document.pumpStatus : "unknown",
      mintAccount: {
        status: safeStatus(mintAccount.status),
        ownerProgram: owner(mintAccount.ownerProgram),
        tokenProgram: mintAccount.tokenProgram === "spl-token" || mintAccount.tokenProgram === "token-2022" ? mintAccount.tokenProgram : null,
        dataLength: typeof mintAccount.dataLength === "number" && Number.isSafeInteger(mintAccount.dataLength) && mintAccount.dataLength >= 0 ? mintAccount.dataLength : null,
        sha256: sha(mintAccount.sha256),
        fields: {
          initialized: safeField(mintFields.initialized, "boolean"),
          decimals: safeField(mintFields.decimals, "number"),
          supplyAtomic: safeField(mintFields.supplyAtomic, "string"),
          mintAuthority: safeField(mintFields.mintAuthority, "string"),
          freezeAuthority: safeField(mintFields.freezeAuthority, "string"),
        },
        extensions: ["none", "present_unparsed", "unknown"].includes(String(mintAccount.extensions)) ? mintAccount.extensions : "unknown",
        reason: boundedText(mintAccount.reason, 220),
      },
      bondingCurve: {
        address: curveAddress,
        status: safeStatus(curve.status),
        ownerProgram: owner(curve.ownerProgram),
        dataLength: typeof curve.dataLength === "number" && Number.isSafeInteger(curve.dataLength) && curve.dataLength >= 0 ? curve.dataLength : null,
        sha256: sha(curve.sha256),
        complete,
        quoteMint,
        reservesAtomic: reservesAtomic && curve.status === "observed" && complete.status === "observed" && complete.value === false && document.pumpStatus === "confirmed_open_curve"
          ? reservesAtomic
          : null,
        reason: boundedText(curve.reason, 240),
      },
      decoder: isRecord(document.decoder) ? {
        version: document.decoder.version === "pump-bonding-curve-stable-prefix-v1" ? document.decoder.version : "unknown",
        officialIdlAccountDiscriminator: typeof document.decoder.officialIdlAccountDiscriminator === "string" && /^[a-f0-9]{16}$/.test(document.decoder.officialIdlAccountDiscriminator) ? document.decoder.officialIdlAccountDiscriminator : null,
        officialProgramDocumentation: document.decoder.officialProgramDocumentation === "https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md" ? document.decoder.officialProgramDocumentation : null,
        limitations: Array.isArray(document.decoder.limitations) ? document.decoder.limitations.slice(0, 4).flatMap(item => { const value = boundedText(item, 220); return value ? [value] : []; }) : [],
      } : null,
      limitations: Array.isArray(document.limitations) ? document.limitations.slice(0, 8).flatMap(item => { const value = boundedText(item, 220); return value ? [value] : []; }) : [],
      interpretation: "One finalized, exact-mint chain observation. Descriptive provenance only; not a safety assessment, price, yield estimate, or trade recommendation.",
    };
  }

  const findings = Array.isArray(document.findings) ? document.findings : [];
  const shown = findings.slice(0, MAX_DISPLAY_FINDINGS).flatMap((finding) => {
    if (!isRecord(finding) || !isRecord(finding.evidence)) return [];
    const file = boundedText(finding.evidence.file, 300);
    const line = finding.evidence.line;
    const severity = finding.severity === "high" || finding.severity === "medium" ? finding.severity : "unknown";
    const ruleId = boundedText(finding.ruleId, 80);
    if (!file || !Number.isSafeInteger(line) || !ruleId) return [];
    return [{
      ruleId,
      severity,
      title: boundedText(finding.title, 220),
      location: { file, line },
      sourceSha256: typeof finding.evidence.sourceSha256 === "string" && /^[a-f0-9]{64}$/.test(finding.evidence.sourceSha256)
        ? finding.evidence.sourceSha256 : null,
      heuristic: finding.heuristic === true,
      proofOfExploitability: false,
    }];
  });
  return {
    scope: document.scope === "repository-src-typescript-only" ? document.scope : "local-typescript-only",
    filesAnalyzed: Number.isSafeInteger(document.filesAnalyzed) ? document.filesAnalyzed : null,
    totalBytes: Number.isSafeInteger(document.totalBytes) ? document.totalBytes : null,
    findings: shown,
    findingsOmitted: Math.max(0, findings.length - shown.length),
    limitations: Array.isArray(document.limitations) ? document.limitations.slice(0, 8).flatMap((item) => {
      const text = boundedText(item, 200);
      return text === null ? [] : [text];
    }) : [],
    interpretation: "Static heuristic leads only; not proof of exploitability and not a security audit. Review locally before drawing conclusions.",
  };
}

/** Build a curated report from verified local artifacts; never reads arbitrary paths. */
export function formatResearchRunReport(
  db: Database.Database,
  runId: string,
  artifactReader: ResearchArtifactReader = readResearchArtifact,
  artifactOptions: ResearchArtifactReaderOptions = {},
): string {
  const run = getResearchAgentRun(runId, db);
  if (!run) throw new Error("research-agent run was not found");
  const lanes = run.lanes.map((lane) => {
    const artifact = lane.artifact;
    if (!artifact) return {
      lane: lane.lane,
      status: lane.status,
      verdict: lane.verdict,
      source: boundedText(lane.source, 200),
      observedAt: boundedText(lane.observedAt, 40),
      observedCount: lane.observedCount,
      missingCount: lane.missingCount,
      findingCount: lane.findingCount,
      artifact: null,
      evidence: null,
    };

    if (!Object.hasOwn(ARTIFACT_SCHEMAS, artifact.kind)) throw new Error("research artifact receipt uses an unsupported kind");
    if (!lane.sourceSnapshotId || !lane.sourceSnapshotSha256) throw new Error("research artifact receipt is missing snapshot provenance");
    const kind = artifact.kind as keyof typeof ARTIFACT_SCHEMAS;
    const schemaVersion = artifact.schemaVersion ?? ARTIFACT_SCHEMAS[kind];
    if (!ARTIFACT_SCHEMA_VERSIONS[kind].includes(schemaVersion)) throw new Error("research artifact receipt uses an unsupported schema version");
    const expected: ExpectedResearchArtifact = {
      id: artifact.id,
      runId: run.id,
      unitId: lane.unitId,
      kind,
      schemaVersion,
      sha256: artifact.sha256,
      createdAt: artifact.createdAt,
      snapshotId: lane.sourceSnapshotId,
      snapshotSha256: lane.sourceSnapshotSha256,
    };
    let document: unknown;
    try {
      document = JSON.parse(artifactReader(db, expected, artifactOptions)) as unknown;
    } catch {
      // Avoid leaking local filesystem paths or reader diagnostics in the report.
      throw new Error(`research artifact for ${lane.lane} could not be verified`);
    }
    return {
      lane: lane.lane,
      status: lane.status,
      verdict: lane.verdict,
      source: boundedText(lane.source, 200),
      observedAt: boundedText(lane.observedAt, 40),
      observedCount: lane.observedCount,
      missingCount: lane.missingCount,
      findingCount: lane.findingCount,
      artifact: { kind, schemaVersion, sha256: artifact.sha256, createdAt: boundedText(artifact.createdAt, 40), verification: "verified" },
      evidence: summarizeArtifact(kind, document),
    };
  });
  const report = {
    schemaVersion: "research-agent-report-v1",
    run: {
      id: run.id,
      status: run.status,
      policyVersion: run.policyVersion,
      policyVerdict: run.policyVerdict,
      selectedActions: run.selectedActions,
      startedAt: boundedText(run.startedAt, 40),
      completedAt: boundedText(run.completedAt, 40),
      inputSha256: run.inputSha256,
      modelUsed: false,
    },
    boundaries: {
      targetRequests: 0,
      walletSigning: false,
      tradeOrDeposit: false,
      messageOrSubmission: false,
      publicContentChanged: false,
      accountingEntry: false,
    },
    lanes,
  };
  const output = JSON.stringify(report, null, 2);
  if (Buffer.byteLength(output, "utf8") > MAX_REPORT_BYTES) throw new Error("research report exceeds its display size limit");
  return output;
}

function parseOnceOptions(args: string[]): { key?: string; tokenAddress?: string; pumpMint?: string } {
  const parsed: { key?: string; tokenAddress?: string; pumpMint?: string } = {};
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    const value = args[index + 1];
    if ((flag !== "--key" && flag !== "--token" && flag !== "--pump-mint") || !value || value.startsWith("--")) throw new Error(USAGE);
    if (flag === "--key") {
      if (parsed.key !== undefined) throw new Error("--key may be supplied only once");
      parsed.key = value;
    } else if (flag === "--token") {
      if (parsed.tokenAddress !== undefined) throw new Error("--token may be supplied only once");
      if (!/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value)) {
        throw new Error("--token requires one non-zero 20-byte hex address");
      }
      parsed.tokenAddress = value.toLowerCase();
    } else {
      if (parsed.pumpMint !== undefined) throw new Error("--pump-mint may be supplied only once");
      try {
        const bytes = getAddressEncoder().encode(address(value));
        if (bytes.byteLength !== 32 || bytes.every(byte => byte === 0)) throw new Error();
      } catch { throw new Error("--pump-mint requires one non-zero 32-byte Solana address"); }
      parsed.pumpMint = value;
    }
    index += 1;
  }
  return parsed;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "list" && args.length === 0) {
    const db = openDatabaseReadOnly();
    try {
      const runs = listResearchAgentRuns(db);
      if (runs.length === 0) {
        console.log("No research-agent runs recorded.");
        return;
      }
      for (const run of runs) {
        const lanes = run.lanes.map((lane) => `${lane.lane}:${lane.status}/${lane.verdict}`).join(", ") || "no lanes";
        console.log(`${run.startedAt} ${run.id} ${run.status} ${lanes}`);
      }
    } finally {
      db.close();
    }
    return;
  }

  if (command === "show" && args.length === 1) {
    const db = openDatabaseReadOnly();
    try {
      console.log(formatResearchRunReport(db, args[0]!));
    } finally {
      db.close();
    }
    return;
  }

  if (command === "once") {
    const options = parseOnceOptions(args);
    assertRuntimeDatabaseReady();
    // A stable UTC daily key makes accidental same-day reruns idempotent.
    const key = options.key ?? `research:${new Date().toISOString().slice(0, 10)}`;
    const run = await runResearchAgent(key, { tokenAddress: options.tokenAddress, pumpMint: options.pumpMint });
    console.log(JSON.stringify(run, null, 2));
    return;
  }

  throw new Error(USAGE);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error: unknown) => {
    console.error("research agent:", safeErrorMessage(error));
    process.exitCode = 1;
  });
}
