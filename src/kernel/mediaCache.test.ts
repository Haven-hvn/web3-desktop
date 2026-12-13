import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import {
  clearMediaCache,
  deleteCachedMedia,
  getCachedMedia,
  getMediaCacheStats,
  hasCachedMedia,
  putCachedMedia,
} from "./mediaCache.ts";

// In-memory IndexedDB: the module opens its DB lazily on first use, so
// installing the factory before any call is enough.
const factory = new IDBFactory();
(globalThis as { indexedDB?: unknown }).indexedDB = factory;

const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill).buffer;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mediaCache", () => {
  it("upgrades a v1 database and reads sizes from the compound index", async () => {
    // Seed a v1-shaped database (single-field index, no size in the key).
    await new Promise<void>((resolve, reject) => {
      const req = factory.open("haven-os-media-cache", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("entries", { keyPath: "key" });
        store.createIndex("by_lastAccessedAt", "lastAccessedAt", { unique: false });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("entries", "readwrite");
        tx.objectStore("entries").put({
          key: "legacy",
          bytes: new Uint8Array(4).buffer,
          mimeType: "application/octet-stream",
          size: 4,
          encrypted: false,
          createdAt: 1,
          lastAccessedAt: 2,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });

    const stats = await getMediaCacheStats();
    assert.equal(stats.count, 1);
    assert.equal(stats.totalBytes, 4);
    const hit = await getCachedMedia("legacy");
    assert.equal(hit?.size, 4);
    await clearMediaCache();
  });

  it("round-trips put/get/has/delete and reports stats", async () => {
    await clearMediaCache();
    const res = await putCachedMedia({ key: "a", bytes: bytes(11), mimeType: "audio/mpeg" });
    assert.equal(res.stored, true);
    assert.equal(await hasCachedMedia("a"), true);
    const got = await getCachedMedia("a");
    assert.equal(got?.size, 11);
    assert.equal(got?.mimeType, "audio/mpeg");
    assert.equal(new Uint8Array(got!.bytes)[0], 7);

    let stats = await getMediaCacheStats();
    assert.equal(stats.count, 1);
    assert.equal(stats.totalBytes, 11);

    await deleteCachedMedia("a");
    assert.equal(await hasCachedMedia("a"), false);
    stats = await getMediaCacheStats();
    assert.equal(stats.count, 0);
    assert.equal(stats.totalBytes, 0);
  });

  it("rejects empty keys, empty payloads, and oversize entries", async () => {
    await clearMediaCache();
    assert.equal((await putCachedMedia({ key: "  ", bytes: bytes(1) })).stored, false);
    assert.equal((await putCachedMedia({ key: "x", bytes: new ArrayBuffer(0) })).stored, false);
    assert.equal((await putCachedMedia({ key: "big", bytes: bytes(50) }, 10)).stored, false);
  });

  it("evicts least-recently-accessed entries to fit the budget", async () => {
    await clearMediaCache();
    await putCachedMedia({ key: "old", bytes: bytes(60) }, 100);
    await sleep(10);
    const res = await putCachedMedia({ key: "new", bytes: bytes(60) }, 100);
    assert.equal(res.stored, true);
    assert.equal(res.evictedCount, 1);
    assert.equal(await hasCachedMedia("old"), false);
    assert.equal(await hasCachedMedia("new"), true);
  });

  it("a get() touch protects an entry from eviction", async () => {
    await clearMediaCache();
    await putCachedMedia({ key: "a", bytes: bytes(40) }, 100);
    await sleep(10);
    await putCachedMedia({ key: "b", bytes: bytes(40) }, 100);
    await sleep(10);
    await getCachedMedia("a"); // touch: b is now least-recently accessed
    await sleep(10);
    await putCachedMedia({ key: "c", bytes: bytes(40) }, 100);
    assert.equal(await hasCachedMedia("a"), true);
    assert.equal(await hasCachedMedia("b"), false);
    assert.equal(await hasCachedMedia("c"), true);
    const stats = await getMediaCacheStats();
    assert.equal(stats.count, 2);
    assert.equal(stats.totalBytes, 80);
  });
});
