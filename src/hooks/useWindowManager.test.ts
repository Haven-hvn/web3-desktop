import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadPersistedWindows, sanitizeRoutePath } from "./useWindowManager.ts";

const STORAGE_KEY = "haven-os:open-windows:v1";

function stubStorage(raw: string | null) {
  const map = new Map<string, string>();
  if (raw !== null) map.set(STORAGE_KEY, raw);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function persisted(windows: unknown[]): string {
  return JSON.stringify({ version: 1, windows });
}

function win(over: Record<string, unknown>) {
  return {
    id: "w1",
    appId: "explorer",
    x: 10,
    y: 20,
    width: 800,
    height: 500,
    minimized: false,
    maximized: false,
    zIndex: 11,
    ...over,
  };
}

describe("loadPersistedWindows (session restore)", () => {
  it("returns an empty workspace when nothing is stored", () => {
    stubStorage(null);
    assert.deepEqual(loadPersistedWindows(new Set(["explorer"]), 1200), {
      windows: [],
      activeWindowId: null,
      zCounter: 10,
    });
  });

  it("returns an empty workspace on malformed storage", () => {
    stubStorage("{not json");
    assert.equal(loadPersistedWindows(undefined, 1200).windows.length, 0);
    stubStorage(JSON.stringify({ windows: "nope" }));
    assert.equal(loadPersistedWindows(undefined, 1200).windows.length, 0);
  });

  it("restores valid windows, sanitizes launch params, picks the topmost visible as active", () => {
    stubStorage(
      persisted([
        win({ id: "a", zIndex: 5, minimized: true }),
        win({
          id: "b",
          appId: "planet",
          zIndex: 9,
          title: "Welcome back",
          launchParams: { entityKey: "0xabc", tab: 42, token: "0xtok", evil: "x" },
        }),
      ]),
    );
    const state = loadPersistedWindows(new Set(["explorer", "planet"]), 1200);
    assert.equal(state.windows.length, 2);
    assert.equal(state.activeWindowId, "b");
    assert.equal(state.zCounter, 10);
    const b = state.windows.find((w) => w.id === "b")!;
    assert.equal(b.title, "Welcome back");
    assert.deepEqual(b.launchParams, { entityKey: "0xabc", token: "0xtok" });
  });

  it("drops dialogs, link apps, uninstalled apps, duplicates and junk rows", () => {
    stubStorage(
      persisted([
        win({ id: "keep" }),
        win({ id: "dlg1", appId: "install" }),
        win({ id: "dlg2", appId: "shutdown" }),
        win({ id: "link", appId: "haven-stems" }),
        win({ id: "gone", appId: "wallet" }),
        win({ id: "keep" }),
        win({ id: "bogus", appId: "not-an-app" }),
        null,
        "junk",
      ]),
    );
    const state = loadPersistedWindows(new Set(["explorer"]), 1200);
    assert.deepEqual(
      state.windows.map((w) => w.id),
      ["keep"],
    );
  });

  it("repairs bad geometry to sane minimums and defaults", () => {
    stubStorage(persisted([win({ x: "left", y: NaN, width: 10, height: -5 })]));
    const [w] = loadPersistedWindows(new Set(["explorer"]), 1200).windows;
    assert.equal(w.x, 96);
    assert.equal(w.y, 40);
    assert.equal(w.width, 280);
    assert.equal(w.height, 220);
  });

  it("caps restored windows (6 desktop, 3 mobile), keeping the highest z-order", () => {
    const many = Array.from({ length: 8 }, (_, i) => win({ id: `w${i}`, zIndex: 20 + i }));
    stubStorage(persisted(many));
    const desktop = loadPersistedWindows(new Set(["explorer"]), 1280);
    assert.deepEqual(
      desktop.windows.map((w) => w.id),
      ["w2", "w3", "w4", "w5", "w6", "w7"],
    );
    const mobile = loadPersistedWindows(new Set(["explorer"]), 390);
    assert.deepEqual(
      mobile.windows.map((w) => w.id),
      ["w5", "w6", "w7"],
    );
  });

  it("does not resurrect the old workspace on a deep-link arrival", () => {
    stubStorage(persisted([win({ id: "old" })]));
    (globalThis as { window?: unknown }).window = {
      location: { search: "?app=explorer&entityKey=0xabc" },
    };
    try {
      const state = loadPersistedWindows(new Set(["explorer"]), 1200);
      assert.equal(state.windows.length, 0);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
    // A plain load (no ?app=) still restores.
    const restored = loadPersistedWindows(new Set(["explorer"]), 1200);
    assert.equal(restored.windows.length, 1);
  });

  it("restores maximized windows with their restore geometry intact", () => {
    stubStorage(
      persisted([
        win({ id: "m", maximized: true, restore: { x: 30, y: 40, width: 700, height: 450 } }),
      ]),
    );
    const [w] = loadPersistedWindows(new Set(["explorer"]), 1200).windows;
    assert.equal(w.maximized, true);
    assert.deepEqual(w.restore, { x: 30, y: 40, width: 700, height: 450 });
  });
});

describe("sanitizeRoutePath", () => {
  it("accepts plain relative board routes (with query)", () => {
    assert.equal(sanitizeRoutePath("/board?b=meta"), "/board?b=meta");
    assert.equal(sanitizeRoutePath("/r/meta/"), "/r/meta/");
    assert.equal(sanitizeRoutePath("/comments/?id=0xabc"), "/comments/?id=0xabc");
  });

  it("rejects absolute, protocol-relative, traversal and junk routes", () => {
    assert.equal(sanitizeRoutePath("https://evil.example/phish"), undefined);
    assert.equal(sanitizeRoutePath("//evil.example/phish"), undefined);
    assert.equal(sanitizeRoutePath("/../secret"), undefined);
    assert.equal(sanitizeRoutePath("/board/../../etc"), undefined);
    assert.equal(sanitizeRoutePath("board?b=x"), undefined);
    assert.equal(sanitizeRoutePath(""), undefined);
    assert.equal(sanitizeRoutePath(42), undefined);
    assert.equal(sanitizeRoutePath(undefined), undefined);
    assert.equal(sanitizeRoutePath(`/${"a".repeat(400)}`), undefined);
  });

  it("restores a persisted in-app route, drops a hostile one", () => {
    stubStorage(persisted([win({ id: "ok", launchParams: { path: "/board?b=meta" } })]));
    const [w] = loadPersistedWindows(new Set(["explorer"]), 1200).windows;
    assert.equal(w.launchParams?.path, "/board?b=meta");

    stubStorage(persisted([win({ id: "bad", launchParams: { path: "//evil.example" } })]));
    const [bad] = loadPersistedWindows(new Set(["explorer"]), 1200).windows;
    assert.equal(bad.launchParams?.path, undefined);
  });
});
