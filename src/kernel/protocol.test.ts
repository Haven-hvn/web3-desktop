import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGateDirectory,
  classifyGateStanding,
  currentEpochNow,
  epochSecondsRemaining,
  EPOCH_LENGTH_SECONDS,
  formatBytes,
  formatTokenAmount,
  getCompatibleApps,
  implicitBoardSlug,
  makeGateKey,
  computeNewEntities,
  nextSeenSnapshot,
  parseSeenEntitiesSnapshot,
  partitionGatesByStanding,
  shortAddress,
  shortKey,
  type GateTokenMetadata,
  type HavenEntity,
  type HavenGateRef,
} from "./protocol.ts";

function ent(over: Partial<HavenEntity>): HavenEntity {
  return {
    key: "0xabc0000000000000000000000000000000000001",
    owner: "0x1111111111111111111111111111111111111111",
    creator: "0x1111111111111111111111111111111111111111",
    createdAt: 1000,
    expiresAt: 0,
    grp: "haven.file.full",
    title: "Thing",
    mime: 0,
    mimeType: "application/octet-stream",
    sealedMask: 0,
    gateKey: "public",
    payload: null,
    hasAttestation: false,
    rawAttributes: {},
    ...over,
  };
}

const GATE: HavenGateRef = {
  type: 3,
  chainId: 8453,
  chainVariant: "BaseMainnet",
  tokenAddress: "0xAbC0000000000000000000000000000000000dEaD",
  threshold: "1000000000000000000",
  epoch: 42,
};
const GATE_KEY = makeGateKey(GATE);

describe("formatTokenAmount", () => {
  it("formats whole tokens and truncates the fraction to 3 digits", () => {
    assert.equal(formatTokenAmount(1500000n, 6), "1.5");
    assert.equal(formatTokenAmount(1000000n, 6), "1");
    assert.equal(formatTokenAmount(1234567n, 6), "1.234");
    assert.equal(formatTokenAmount(999n, 2), "9.99");
    assert.equal(formatTokenAmount(0n, 18), "0");
    assert.equal(formatTokenAmount(5n, 6), "0");
  });

  it("handles tokens with more than 18 decimals at their real scale", () => {
    assert.equal(formatTokenAmount(1500000000000000000000000n, 24), "1.5");
    assert.equal(formatTokenAmount(123456789000000000n, 18), "0.123");
  });

  it("passes raw integers through at zero decimals and handles undefined", () => {
    assert.equal(formatTokenAmount(42n, 0), "42");
    assert.equal(formatTokenAmount(undefined, 18), "—");
  });
});

describe("formatBytes / short forms", () => {
  it("formats sizes plainly", () => {
    assert.equal(formatBytes(0), "—");
    assert.equal(formatBytes(-1), "—");
    assert.equal(formatBytes(500), "500 B");
    assert.equal(formatBytes(1500), "1.5 KB");
    assert.equal(formatBytes(1024 * 1024), "1.0 MB");
  });

  it("shortens addresses and keys", () => {
    assert.equal(shortAddress("0x1111111111111111111111111111111111111111"), "0x1111…1111");
    assert.equal(shortAddress(""), "unknown");
    assert.equal(shortKey("0xabcdef0123"), "abcdef01");
    assert.equal(shortKey(""), "");
  });
});

describe("gate keys and slugs", () => {
  it("builds the canonical gate key", () => {
    assert.equal(makeGateKey(undefined), "public");
    assert.equal(GATE_KEY, "gate:8453:0xabc0000000000000000000000000000000000dead:1000000000000000000");
  });

  it("derives the implicit board slug from the token", () => {
    assert.equal(implicitBoardSlug(undefined), "public");
    assert.equal(implicitBoardSlug(GATE), "g.8453.abc000000000");
  });
});

describe("epochs", () => {
  it("computes the current epoch and time remaining from Date.now", () => {
    const fixed = (EPOCH_LENGTH_SECONDS * 100 + 3600) * 1000;
    const original = Date.now;
    Date.now = () => fixed;
    try {
      assert.equal(currentEpochNow(), 100);
      assert.equal(epochSecondsRemaining(), EPOCH_LENGTH_SECONDS - 3600);
    } finally {
      Date.now = original;
    }
  });
});

describe("getCompatibleApps", () => {
  it("routes media, boards, dance packs, and mint files", () => {
    assert.deepEqual(getCompatibleApps(ent({ grp: "haven.video.full" })), ["haven-media", "fairhaven", "redhaven", "explorer"]);
    assert.deepEqual(getCompatibleApps(ent({ grp: "haven.audio.full" })), ["haven-media", "fairhaven", "redhaven", "explorer"]);
    assert.deepEqual(getCompatibleApps(ent({ grp: "haven.board.post" })), ["fairhaven", "redhaven", "explorer"]);
    // haven.file.full is a full group, so boards appear alongside the game.
    assert.deepEqual(
      getCompatibleApps(ent({ dance: { packName: "P", songCount: 1, songs: [], isSample: false } })),
      ["feetonfire", "fairhaven", "redhaven", "explorer"],
    );
    assert.deepEqual(
      getCompatibleApps(ent({ gateJson: "{}", sealedTextB64: "AA==" })),
      ["fairhaven", "redhaven", "haven-trade", "explorer"],
    );
    // An unknown-group file with no media/mint markers only opens in My Files.
    assert.deepEqual(getCompatibleApps(ent({ grp: "haven.custom.thing" })), ["explorer"]);
  });

  it("treats media locators with known mimes as media", () => {
    const apps = getCompatibleApps(ent({ media: { mime: 4 } }));
    assert.ok(apps.includes("haven-media"));
  });
});

describe("buildGateDirectory", () => {
  it("groups by gate, dedupes uploaders, and counts attestations", () => {
    const a = ent({ key: "0xa1", gate: GATE, gateKey: GATE_KEY, grp: "haven.audio.full", hasAttestation: true });
    const b = ent({ key: "0xa2", gate: GATE, gateKey: GATE_KEY, grp: "haven.board.post", owner: "0x2222222222222222222222222222222222222222" });
    const c = ent({ key: "0xa3", gate: GATE, gateKey: GATE_KEY, grp: "haven.audio.full" });
    const pub = ent({ key: "0xb1", grp: "haven.file.full" });
    const dir = buildGateDirectory([a, b, c, pub]);
    assert.equal(dir.length, 2);
    const gated = dir.find((d) => d.gateKey === GATE_KEY)!;
    assert.equal(gated.isPublic, false);
    assert.equal(gated.entities.length, 3);
    assert.equal(gated.uniqueUploaders.length, 2);
    assert.equal(gated.attestedCount, 1);
    assert.equal(gated.countsByGroup["haven.audio.full"], 2);
    const open = dir.find((d) => d.gateKey === "public")!;
    assert.equal(open.isPublic, true);
    // Most-populated folder first.
    assert.equal(dir[0].gateKey, GATE_KEY);
  });

  it("treats a zero threshold as public", () => {
    const zeroGate: HavenGateRef = { ...GATE, threshold: "0" };
    const dir = buildGateDirectory([ent({ key: "0xz", gate: zeroGate, gateKey: makeGateKey(zeroGate) })]);
    assert.equal(dir[0].isPublic, true);
  });

  it("takes title and slug from the earliest board-def entity", () => {
    const def = ent({
      key: "0xd1",
      grp: "haven.board.def",
      board: "myboard",
      title: "My Board",
      gate: GATE,
      gateKey: GATE_KEY,
      createdAt: 500,
      boardDef: { about: "hi", bumpLimit: 1, capacity: 1, pageSize: 1, sealText: true, sealMedia: true },
    });
    const post = ent({ key: "0xd2", grp: "haven.board.post", board: "myboard", gate: GATE, gateKey: GATE_KEY, createdAt: 900 });
    const dir = buildGateDirectory([post, def]);
    assert.equal(dir[0].title, "My Board");
    assert.equal(dir[0].slug, "myboard");
    assert.equal(dir[0].defEntity?.key, "0xd1");
  });
});

describe("gate standing", () => {
  const meta = (over: Partial<GateTokenMetadata>): GateTokenMetadata => ({
    chainId: 8453,
    tokenAddress: GATE.tokenAddress,
    name: "Tok",
    symbol: "TOK",
    decimals: 18,
    fetchedAt: 0,
    ...over,
  });

  it("classifies every standing", () => {
    const dir = buildGateDirectory([ent({ gate: GATE, gateKey: GATE_KEY })]);
    const gated = dir[0];
    const pub = buildGateDirectory([ent({})])[0];
    assert.equal(classifyGateStanding(pub, undefined, false), "public");
    assert.equal(classifyGateStanding(gated, undefined, true), "member-unlocked");
    assert.equal(classifyGateStanding(gated, meta({ isHolder: true }), false), "member-eligible");
    assert.equal(classifyGateStanding(gated, meta({ isHolder: false }), false), "locked");
    assert.equal(classifyGateStanding(gated, undefined, false), "unchecked");
  });

  it("partitions gates by standing", () => {
    const dir = buildGateDirectory([
      ent({ key: "0x1", gate: GATE, gateKey: GATE_KEY }),
      ent({ key: "0x2" }),
    ]);
    const { myDaos, lockedDaos, publicDrives } = partitionGatesByStanding(
      dir,
      (g) => (g.gateKey === GATE_KEY ? meta({ isHolder: true }) : undefined),
      () => false,
    );
    assert.deepEqual(myDaos.map((g) => g.gateKey), [GATE_KEY]);
    assert.equal(lockedDaos.length, 0);
    assert.equal(publicDrives.length, 1);
  });
});

describe("seen-entities snapshot", () => {
  it("parses a valid snapshot, dedupes and drops junk keys", () => {
    const snap = parseSeenEntitiesSnapshot(
      JSON.stringify({ keys: ["0x1", "0x1", "", 42, "0x2"], at: 123 }),
    );
    assert.deepEqual(snap, { keys: ["0x1", "0x2"], at: 123 });
  });

  it("returns null for missing/malformed snapshots", () => {
    assert.equal(parseSeenEntitiesSnapshot(null), null);
    assert.equal(parseSeenEntitiesSnapshot("{broken"), null);
    assert.equal(parseSeenEntitiesSnapshot(JSON.stringify({ keys: "nope" })), null);
    assert.equal(parseSeenEntitiesSnapshot(JSON.stringify([1, 2])), null);
  });

  it("counts nothing as new on a first visit (null snapshot)", () => {
    const entities = [ent({ key: "0x1" }), ent({ key: "0x2" })];
    assert.deepEqual(computeNewEntities(entities, null), []);
  });

  it("finds entities added since the snapshot", () => {
    const entities = [ent({ key: "0x1" }), ent({ key: "0x2" }), ent({ key: "0x3" })];
    const snap = { keys: ["0x1", "0x3"], at: 1 };
    assert.deepEqual(
      computeNewEntities(entities, snap).map((e) => e.key),
      ["0x2"],
    );
  });

  it("nextSeenSnapshot dedupes, skips junk, and stamps the time", () => {
    const snap = nextSeenSnapshot(["0x1", "0x1", "", "0x2"], 999);
    assert.deepEqual(snap, { keys: ["0x1", "0x2"], at: 999 });
  });
});
