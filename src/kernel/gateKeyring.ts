import type { VetKey } from "@icp-sdk/vetkeys";
import type { HavenGateRef } from "./protocol.ts";

// --- Gate keyring (pure storage format) -------------------------------------
// The product promise is "unlock once per folder" — unlocks stay on this
// device for the epoch. Keeping the keyring only in memory made every page
// reload re-lock every folder and demand a fresh signature per folder, so
// serialized VetKeys are stored on this device, each bound to the wallet
// address that unlocked it (`unlockedBy`). The kernel prunes entries whose
// address no longer matches the connected/peeking identity, and disconnect
// or "Forget unlocked folders" clears the map (and this storage) wholesale.
//
// This module is deliberately free of SDK imports (VetKey arrives as a
// type + a caller-supplied deserializer) so it can sit in the entry graph
// while the heavy unlock path (kernel/aol.ts) loads lazily on first unlock.
export interface UnlockedEpochEntry {
  cacheKey: string;
  gateKey: string;
  chainVariant: string;
  tokenAddress: string;
  threshold: string;
  epoch: number;
  unlockedBy: string;
  unlockedAt: number;
  vetKey: VetKey;
}

export function epochKeyringId(gate: HavenGateRef, epoch: number): string {
  return `${gate.chainVariant}:${gate.tokenAddress.toLowerCase()}:${gate.threshold}:${epoch}`;
}

const GATE_KEYRING_STORAGE_KEY = "haven-os:gate-keyring:v1";
const GATE_KEYRING_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const GATE_KEYRING_MAX_ENTRIES = 64;

export interface PersistedGateKeyEntry {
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

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Parse + validate persisted keyring JSON (no VetKey construction). */
export function parsePersistedGateKeyring(
  raw: string | null,
  now: number = Date.now(),
): PersistedGateKeyEntry[] {
  if (!raw) return [];
  let parsed: { entries?: unknown };
  try {
    parsed = JSON.parse(raw) as { entries?: unknown };
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.entries)) return [];
  const valid: PersistedGateKeyEntry[] = [];
  for (const e of parsed.entries as PersistedGateKeyEntry[]) {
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
    valid.push(e);
  }
  return valid;
}

/** Read the persisted entries from this device's storage (validated). */
export function readPersistedGateKeyEntries(): PersistedGateKeyEntry[] {
  try {
    return parsePersistedGateKeyring(localStorage.getItem(GATE_KEYRING_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Turn validated persisted entries back into live keyring entries. */
export function materializeGateKeyring(
  entries: PersistedGateKeyEntry[],
  deserializeVetKey: (bytes: Uint8Array) => VetKey,
): Record<string, UnlockedEpochEntry> {
  const map: Record<string, UnlockedEpochEntry> = {};
  for (const e of entries) {
    try {
      map[e.cacheKey] = {
        cacheKey: e.cacheKey,
        gateKey: e.gateKey,
        chainVariant: e.chainVariant,
        tokenAddress: e.tokenAddress.toLowerCase(),
        threshold: e.threshold,
        epoch: e.epoch,
        unlockedBy: e.unlockedBy,
        unlockedAt: e.unlockedAt,
        vetKey: deserializeVetKey(base64ToBytes(e.vetKeyBase64)),
      };
    } catch {
      // Corrupt entry: skip it rather than failing the whole keyring.
    }
  }
  return map;
}

/** Convenience: read storage and materialize in one call. */
export function loadPersistedGateKeyring(
  deserializeVetKey: (bytes: Uint8Array) => VetKey,
): Record<string, UnlockedEpochEntry> {
  return materializeGateKeyring(readPersistedGateKeyEntries(), deserializeVetKey);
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
