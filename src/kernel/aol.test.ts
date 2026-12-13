import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VetKey } from "@icp-sdk/vetkeys";
import {
  loadPersistedGateKeyring,
  persistGateKeyring,
  type UnlockedEpochEntry,
} from "./aol.ts";

const STORAGE_KEY = "haven-os:gate-keyring:v1";
// BLS12-381 G1 generator, compressed (48 bytes) — a valid VetKey payload.
const G1_GENERATOR_HEX =
  "97f1d3a73197d7942695638c4fa9ac0fc3688c4f9774b905a14e3a3f171bac586c55e83ff97a1aeffb3af00adb22c6bb";

function stubStorage(raw: string | null) {
  const map = new Map<string, string>();
  if (raw !== null) map.set(STORAGE_KEY, raw);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  return map;
}

const TOKEN = `0x${"1".repeat(40)}`;
const OWNER = `0x${"2".repeat(40)}`;

function validEntry(over: Record<string, unknown> = {}) {
  return {
    cacheKey: `EthMainnet:${TOKEN}:1:7`,
    gateKey: `gate:1:${TOKEN}:1`,
    chainVariant: "EthMainnet",
    tokenAddress: TOKEN,
    threshold: "1",
    epoch: 7,
    unlockedBy: OWNER,
    unlockedAt: Date.now(),
    vetKeyBase64: Buffer.from(G1_GENERATOR_HEX, "hex").toString("base64"),
    ...over,
  };
}

function persisted(entries: unknown[]): string {
  return JSON.stringify({ version: 1, entries });
}

describe("persisted gate keyring", () => {
  it("returns {} when nothing is stored or storage is malformed", () => {
    stubStorage(null);
    assert.deepEqual(loadPersistedGateKeyring(), {});
    stubStorage("{broken");
    assert.deepEqual(loadPersistedGateKeyring(), {});
    stubStorage(JSON.stringify({ entries: 42 }));
    assert.deepEqual(loadPersistedGateKeyring(), {});
  });

  it("loads a valid entry with a working VetKey", () => {
    stubStorage(persisted([validEntry()]));
    const map = loadPersistedGateKeyring();
    const entry = map[`EthMainnet:${TOKEN}:1:7`];
    assert.ok(entry);
    assert.equal(entry.unlockedBy, OWNER);
    assert.equal(Buffer.from(entry.vetKey.serialize()).toString("hex"), G1_GENERATOR_HEX);
  });

  it("skips expired, future-dated, malformed and undecodable entries", () => {
    const now = Date.now();
    stubStorage(
      persisted([
        validEntry({ cacheKey: "expired", unlockedAt: now - 181 * 24 * 60 * 60 * 1000 }),
        validEntry({ cacheKey: "future", unlockedAt: now + 60_000 }),
        validEntry({ cacheKey: "badaddr", unlockedBy: "0x1234" }),
        validEntry({ cacheKey: "badthreshold", threshold: "1.5" }),
        validEntry({ cacheKey: "badepoch", epoch: -1 }),
        validEntry({ cacheKey: "badkey", vetKeyBase64: Buffer.from([1, 2, 3]).toString("base64") }),
        validEntry({ cacheKey: "badtoken", tokenAddress: "not-an-address" }),
        null,
      ]),
    );
    assert.deepEqual(loadPersistedGateKeyring(), {});
  });

  it("round-trips through persistGateKeyring", () => {
    const map = stubStorage(null);
    const entry: UnlockedEpochEntry = {
      cacheKey: `BaseMainnet:${TOKEN}:5:3`,
      gateKey: `gate:8453:${TOKEN}:5`,
      chainVariant: "BaseMainnet" as UnlockedEpochEntry["chainVariant"],
      tokenAddress: TOKEN,
      threshold: "5",
      epoch: 3,
      unlockedBy: OWNER,
      unlockedAt: Date.now(),
      vetKey: VetKey.deserialize(Buffer.from(G1_GENERATOR_HEX, "hex")),
    };
    persistGateKeyring({ [entry.cacheKey]: entry });
    assert.ok(map.get(STORAGE_KEY));
    const loaded = loadPersistedGateKeyring();
    assert.equal(loaded[entry.cacheKey]?.vetKey.serialize().length, 48);
    assert.equal(loaded[entry.cacheKey]?.unlockedBy, entry.unlockedBy);
  });
});
