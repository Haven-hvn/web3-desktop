import { Actor, AnonymousIdentity, HttpAgent } from "@icp-sdk/core/agent";
import { IDL } from "@icp-sdk/core/candid";
import { DerivedPublicKey, EncryptedVetKey, IbeCiphertext, TransportSecretKey, VetKey } from "@icp-sdk/vetkeys";
import type { Chain as HavenAolChain } from "haven-aol";
import type { HavenOsConfig } from "./config.ts";
import type { Eip1193Provider } from "./evm.ts";
import { signEip712TypedData } from "./evm.ts";
import { decryptFileFee } from "./fee.ts";
import {
  closeFeeStreamSession,
  ensureFeeStreamServiceWorker,
  FeeStreamingSession,
  registerFeeStreamSession,
} from "./feeStream.ts";
import { currentEpochNow, type HavenEntity, type HavenGateRef } from "./protocol.ts";

export { decryptFileFee, decryptFileFeeRange, deriveFeeKid, encryptFileFee, isFeeEnvelope } from "./fee.ts";
export { closeFeeStreamSession, ensureFeeStreamServiceWorker, FeeStreamingSession } from "./feeStream.ts";

export interface UnlockedEpochEntry {
  cacheKey: string;
  gateKey: string;
  chainVariant: HavenAolChain;
  tokenAddress: string;
  threshold: string;
  epoch: number;
  unlockedBy: string;
  unlockedAt: number;
  vetKey: VetKey;
}

// --- Persisted gate keyring -------------------------------------------------
// The product promise is "unlock once per folder" — unlocks stay on this
// device for the epoch. Keeping the keyring only in memory made every page
// reload re-lock every folder and demand a fresh signature per folder, so
// serialized VetKeys are stored on this device, each bound to the wallet
// address that unlocked it (`unlockedBy`). The kernel prunes entries whose
// address no longer matches the connected/peeking identity, and disconnect
// or "Forget unlocked folders" clears the map (and this storage) wholesale.
const GATE_KEYRING_STORAGE_KEY = "haven-os:gate-keyring:v1";
const GATE_KEYRING_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const GATE_KEYRING_MAX_ENTRIES = 64;

interface PersistedGateKeyEntry {
  cacheKey: string;
  gateKey: string;
  chainVariant: string;
  tokenAddress: string;
  threshold: string;
  epoch: number;
  unlockedBy: string;
  unlockedAt: number;
  vetKeyBase64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function loadPersistedGateKeyring(): Record<string, UnlockedEpochEntry> {
  try {
    const raw = localStorage.getItem(GATE_KEYRING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { entries?: PersistedGateKeyEntry[] };
    if (!Array.isArray(parsed.entries)) return {};
    const now = Date.now();
    const map: Record<string, UnlockedEpochEntry> = {};
    for (const e of parsed.entries) {
      if (
        typeof e?.cacheKey !== "string" || !e.cacheKey ||
        typeof e?.gateKey !== "string" || !e.gateKey ||
        typeof e?.chainVariant !== "string" || !e.chainVariant ||
        typeof e?.tokenAddress !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(e.tokenAddress) ||
        typeof e?.threshold !== "string" || !/^\d+$/.test(e.threshold) ||
        typeof e?.epoch !== "number" || !Number.isInteger(e.epoch) || e.epoch < 0 ||
        typeof e?.unlockedBy !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(e.unlockedBy) ||
        typeof e?.unlockedAt !== "number" || !Number.isFinite(e.unlockedAt) ||
        now - e.unlockedAt < 0 || now - e.unlockedAt > GATE_KEYRING_MAX_AGE_MS ||
        typeof e?.vetKeyBase64 !== "string" || !e.vetKeyBase64
      ) {
        continue;
      }
      try {
        map[e.cacheKey] = {
          cacheKey: e.cacheKey,
          gateKey: e.gateKey,
          chainVariant: e.chainVariant as HavenAolChain,
          tokenAddress: e.tokenAddress.toLowerCase(),
          threshold: e.threshold,
          epoch: e.epoch,
          unlockedBy: e.unlockedBy,
          unlockedAt: e.unlockedAt,
          vetKey: VetKey.deserialize(base64ToBytes(e.vetKeyBase64)),
        };
      } catch {
        // Corrupt entry: skip it rather than failing the whole keyring.
      }
    }
    return map;
  } catch {
    return {};
  }
}

export function persistGateKeyring(map: Record<string, UnlockedEpochEntry>): void {
  try {
    const entries: PersistedGateKeyEntry[] = Object.values(map)
      .sort((a, b) => b.unlockedAt - a.unlockedAt)
      .slice(0, GATE_KEYRING_MAX_ENTRIES)
      .map((e) => ({
        cacheKey: e.cacheKey,
        gateKey: e.gateKey,
        chainVariant: String(e.chainVariant),
        tokenAddress: e.tokenAddress.toLowerCase(),
        threshold: e.threshold,
        epoch: e.epoch,
        unlockedBy: e.unlockedBy,
        unlockedAt: e.unlockedAt,
        vetKeyBase64: bytesToBase64(e.vetKey.serialize()),
      }));
    localStorage.setItem(GATE_KEYRING_STORAGE_KEY, JSON.stringify({ version: 1, entries }));
  } catch {
    // Storage full/unavailable: keyring stays in memory for this session.
  }
}


function bytesToHex(bytes: Uint8Array): `0x${string}` {
  let out = "0x";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out as `0x${string}`;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function epochKeyringId(gate: HavenGateRef, epoch: number): string {
  return `${gate.chainVariant}:${gate.tokenAddress.toLowerCase()}:${gate.threshold}:${epoch}`;
}

async function computeDerivationInputV3(
  chain: HavenAolChain,
  tokenAddress: string,
  threshold: string,
  epoch: number,
): Promise<Uint8Array> {
  const effectiveEpoch = threshold === "0" ? 0 : epoch;
  const preimage = `accessol_v3:${chain}:${tokenAddress.toLowerCase()}:${threshold}:${effectiveEpoch}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(preimage));
  return new Uint8Array(digest);
}

function buildGateRequestV3TypedData(args: {
  evmAddress: string;
  transportPublicKey: Uint8Array;
  epoch: number;
  nonce: bigint;
  eip712ChainId: number;
  eip712VerifyingContract: string;
}) {
  return {
    domain: {
      name: "HavenAOL",
      chainId: args.eip712ChainId,
      verifyingContract: args.eip712VerifyingContract,
    },
    primaryType: "GateRequestV3",
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      GateRequestV3: [
        { name: "evmAddress", type: "address" },
        { name: "transportPublicKey", type: "bytes" },
        { name: "epoch", type: "uint256" },
        { name: "nonce", type: "uint256" },
      ],
    },
    message: {
      evmAddress: args.evmAddress,
      transportPublicKey: bytesToHex(args.transportPublicKey),
      epoch: String(args.epoch),
      nonce: args.nonce.toString(),
    },
  };
}

const ChainVariantIdl = IDL.Variant({
  EthMainnet: IDL.Null,
  EthSepolia: IDL.Null,
  ArbitrumOne: IDL.Null,
  BaseMainnet: IDL.Null,
  OptimismMainnet: IDL.Null,
});

const GateRequestV3Idl = IDL.Record({
  chain: ChainVariantIdl,
  tokenAddress: IDL.Text,
  threshold: IDL.Nat,
  epoch: IDL.Nat,
  evmAddress: IDL.Text,
  transportPublicKey: IDL.Vec(IDL.Nat8),
  nonce: IDL.Nat,
  signature: IDL.Vec(IDL.Nat8),
  eip712ChainId: IDL.Nat,
  eip712VerifyingContract: IDL.Text,
});

const GateErrorIdl = IDL.Variant({
  InsufficientBalance: IDL.Record({ required: IDL.Nat, actual: IDL.Nat }),
  InvalidAddress: IDL.Text,
  InvalidThreshold: IDL.Null,
  InvalidEpoch: IDL.Text,
  EvmRpcError: IDL.Text,
  VetKDError: IDL.Text,
  InvalidSignature: IDL.Text,
  NonceAlreadyUsed: IDL.Null,
});

const GateResultIdl = IDL.Variant({
  ok: IDL.Record({
    encrypted_key: IDL.Vec(IDL.Nat8),
    verification_key: IDL.Vec(IDL.Nat8),
  }),
  err: GateErrorIdl,
});

const v3IdlFactory = () =>
  IDL.Service({
    requestDecryptionKeyV3: IDL.Func([GateRequestV3Idl], [GateResultIdl], []),
    getCurrentEpoch: IDL.Func([], [IDL.Nat], ["query"]),
    getAttestationPublicKey: IDL.Func([], [IDL.Vec(IDL.Nat8)], ["query"]),
  });

async function createCanisterActor(config: HavenOsConfig) {
  const agent = await HttpAgent.create({
    host: config.icpHost,
    identity: new AnonymousIdentity(),
    verifyQuerySignatures: false,
  });
  if (config.havenAolFetchRootKey) {
    await agent.fetchRootKey();
  }
  return Actor.createActor(v3IdlFactory, {
    agent,
    canisterId: config.havenAolCanisterId,
  });
}

/**
 * Race a canister call against a hard timeout: the ICP agent has no
 * built-in request timeout, so a hung endpoint would strand Status
 * probes and unlock flows indefinitely. The underlying request may
 * still settle in the background (harmless — callers have moved on).
 */
async function withCanisterTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s — please try again.`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function probeHavenAolCanister(config: HavenOsConfig): Promise<{
  online: boolean;
  canisterEpoch: number | null;
  rttMs: number;
  error?: string;
}> {
  const t0 = performance.now();
  try {
    const actor = await createCanisterActor(config);
    const epochBig = (await withCanisterTimeout(actor.getCurrentEpoch(), 8000, "Unlock helper check")) as bigint;
    return {
      online: true,
      canisterEpoch: Number(epochBig),
      rttMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    return {
      online: false,
      canisterEpoch: null,
      rttMs: Math.round(performance.now() - t0),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Performs a real Haven-AOL v3 epoch unlock (EIP-712 signature -> ICP VetKD canister -> VetKey recovery).
 * Once unlocked, the VetKey is held in the OS Keyring so EVERY Haven app on the desktop can decrypt
 * sealed text and media for that (chain, token, threshold, epoch) without prompting again.
 */
export async function unlockGateEpochV3(args: {
  config: HavenOsConfig;
  gate: HavenGateRef;
  epoch?: number;
  provider: Eip1193Provider;
  evmAddress: string;
}): Promise<UnlockedEpochEntry> {
  const epoch = args.epoch ?? args.gate.epoch ?? currentEpochNow();
  const tsk = TransportSecretKey.random();
  const transportPublicKey = tsk.publicKeyBytes();

  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const nonce = BigInt(bytesToHex(nonceBytes));

  const typedData = buildGateRequestV3TypedData({
    evmAddress: args.evmAddress,
    transportPublicKey,
    epoch,
    nonce,
    eip712ChainId: args.config.eip712ChainId,
    eip712VerifyingContract: args.config.havenAolVerifyingContract,
  });

  const sigHex = await signEip712TypedData(args.provider, args.evmAddress, typedData);
  const sigBytes = hexToBytes(sigHex);
  if (sigBytes.length !== 65) {
    throw new Error(`Expected 65-byte EIP-712 signature, got ${sigBytes.length}`);
  }

  const actor = await createCanisterActor(args.config);
  const req = {
    chain: { [args.gate.chainVariant]: null },
    tokenAddress: args.gate.tokenAddress.toLowerCase(),
    threshold: BigInt(args.gate.threshold || "0"),
    epoch: BigInt(epoch),
    evmAddress: args.evmAddress,
    transportPublicKey: Array.from(transportPublicKey),
    nonce,
    signature: Array.from(sigBytes),
    eip712ChainId: BigInt(args.config.eip712ChainId),
    eip712VerifyingContract: args.config.havenAolVerifyingContract,
  };

  const result = (await withCanisterTimeout(actor.requestDecryptionKeyV3(req), 30000, "Unlock helper")) as
    | { ok: { encrypted_key: Uint8Array | number[]; verification_key: Uint8Array | number[] } }
    | { err: Record<string, unknown> };

  if ("err" in result) {
    const errTag = Object.keys(result.err)[0] ?? "UnknownError";
    const errVal = result.err[errTag];
    if (errTag === "InsufficientBalance") {
      // Required/actual arrive in the token's smallest units — raw numbers
      // like 1000000000000000000 mean nothing to people. The Wallet and
      // My Files surfaces already show the formatted balance for the folder.
      throw new Error("This wallet doesn't hold enough of this folder's token yet — My Files shows how much you have.");
    }
    throw new Error(`Couldn't unlock this folder (${errTag})${errVal ? `: ${String(errVal)}` : ""}`);
  }

  const encKeyBytes = new Uint8Array(result.ok.encrypted_key);
  const verKeyBytes = new Uint8Array(result.ok.verification_key);
  const derivationInput = await computeDerivationInputV3(
    args.gate.chainVariant,
    args.gate.tokenAddress,
    args.gate.threshold,
    epoch,
  );

  const dpk = DerivedPublicKey.deserialize(verKeyBytes);
  const evk = EncryptedVetKey.deserialize(encKeyBytes);
  const vetKey = evk.decryptAndVerify(tsk, dpk, derivationInput);

  return {
    cacheKey: epochKeyringId(args.gate, epoch),
    gateKey: `gate:${args.gate.chainId}:${args.gate.tokenAddress.toLowerCase()}:${args.gate.threshold}`,
    chainVariant: args.gate.chainVariant,
    tokenAddress: args.gate.tokenAddress.toLowerCase(),
    threshold: args.gate.threshold,
    epoch,
    unlockedBy: args.evmAddress,
    unlockedAt: Date.now(),
    vetKey,
  };
}

/**
 * Unwraps an IBE-encrypted AES-256 key from a Haven gate JSON blob using an unlocked VetKey.
 */
export function unwrapAesKeyFromGateJson(gateJson: string, vetKey: VetKey): Uint8Array {
  const parsed = JSON.parse(gateJson) as { encryptedAesKey?: string };
  if (!parsed.encryptedAesKey) {
    throw new Error("This locked file is missing its key.");
  }
  const ctBytes = base64ToBytes(parsed.encryptedAesKey);
  const ibeCt = IbeCiphertext.deserialize(ctBytes);
  return ibeCt.decrypt(vetKey);
}

/**
 * Decrypts Haven's framed AES-GCM layout:
 * `[12-byte base IV][u32LE idx][u32LE len][ct+16 tag]*`
 * with fallback to legacy `[12-byte IV][ct+16 tag]`.
 */
export async function openFramedAesGcm(sealedBytes: Uint8Array, rawAesKey: Uint8Array): Promise<Uint8Array> {
  return decryptFileFee(sealedBytes, rawAesKey);
}

export async function decryptEntityText(entity: HavenEntity, vetKey: VetKey): Promise<string> {
  if (entity.clearText) return entity.clearText;
  if (!entity.sealedTextB64 || !entity.gateJson) {
    throw new Error("This file has nothing locked inside it.");
  }
  const aesKey = unwrapAesKeyFromGateJson(entity.gateJson, vetKey);
  const sealedBytes = base64ToBytes(entity.sealedTextB64);
  const ptBytes = await openFramedAesGcm(sealedBytes, aesKey);
  // Strip Fairhaven zero-padding bucket bytes
  let end = ptBytes.length;
  while (end > 0 && ptBytes[end - 1] === 0) end--;
  const decoded = new TextDecoder().decode(ptBytes.slice(0, end));
  try {
    const obj = JSON.parse(decoded) as { t?: string };
    if (typeof obj.t === "string") return obj.t;
  } catch {
    // Plain UTF-8
  }
  return decoded;
}

export function resolveClearMediaUrl(config: HavenOsConfig, entity: HavenEntity): string | null {
  const fcid = entity.media?.fcid;
  if (!fcid) return null;
  const gw = config.ipfsGateway.replace(/\/+$/, "");
  return `${gw}/ipfs/${fcid}`;
}

export async function fetchAndDecryptEntityMedia(
  config: HavenOsConfig,
  entity: HavenEntity,
  vetKey?: VetKey,
): Promise<{ blobUrl: string; mimeType: string; bytes: number }> {
  if (entity.media?.fcid) {
    const url = resolveClearMediaUrl(config, entity)!;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`IPFS gateway returned HTTP ${res.status}`);
    const blob = await res.blob();
    return {
      blobUrl: URL.createObjectURL(blob),
      mimeType: entity.mimeType || blob.type || "application/octet-stream",
      bytes: blob.size,
    };
  }

  if (!entity.media?.piece) {
    throw new Error("This file has no stored copy attached yet.");
  }
  if (!entity.gateJson || !vetKey) {
    throw new Error("Unlock this folder once first to open its locked files.");
  }

  const piece = entity.media.piece;
  const urls = [
    `${config.synapseBaseUrl.replace(/\/+$/, "")}/piece/${piece}`,
    `${config.ipfsGateway.replace(/\/+$/, "")}/ipfs/${piece}`,
  ];

  const aesKey = unwrapAesKeyFromGateJson(entity.gateJson, vetKey);

  // Progressive seekable FEE streaming (O(1) CARv1 index + pre-unwrapped CEK + HTTP Range)
  if (await ensureFeeStreamServiceWorker()) {
    for (const url of urls) {
      try {
        const headers: Record<string, string> = {};
        if (config.synapseApiKey && url.startsWith(config.synapseBaseUrl)) {
          headers["X-API-KEY"] = config.synapseApiKey;
        }
        const session = await FeeStreamingSession.open({
          url,
          headers,
          kek: aesKey,
          mimeType: entity.mimeType || "application/octet-stream",
        });
        if (session) {
          return {
            blobUrl: registerFeeStreamSession(session),
            mimeType: entity.mimeType || "application/octet-stream",
            bytes: session.totalPlaintextLength,
          };
        }
      } catch {
        // Try next URL or fall back to full-buffer download
      }
    }
  }

  let cipherBytes: Uint8Array | null = null;
  let lastErr = "Failed to fetch encrypted bytes";
  for (const url of urls) {
    try {
      const headers: Record<string, string> = {};
      if (config.synapseApiKey && url.startsWith(config.synapseBaseUrl)) {
        headers["X-API-KEY"] = config.synapseApiKey;
      }
      const res = await fetch(url, { headers });
      if (res.ok) {
        cipherBytes = new Uint8Array(await res.arrayBuffer());
        break;
      }
      lastErr = `HTTP ${res.status} from ${new URL(url).host}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }

  if (!cipherBytes) {
    throw new Error(`Couldn't fetch part of that file (${lastErr})`);
  }

  const plain = await openFramedAesGcm(cipherBytes, aesKey);
  const blob = new Blob([plain.slice()], { type: entity.mimeType || "application/octet-stream" });
  return {
    blobUrl: URL.createObjectURL(blob),
    mimeType: entity.mimeType || "application/octet-stream",
    bytes: plain.byteLength,
  };
}
