import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  epochKeyringId,
  materializeGateKeyring,
  persistGateKeyring,
  readPersistedGateKeyEntries,
  type UnlockedEpochEntry,
} from "../kernel/gateKeyring";
import {
  clearArkivCache,
  fetchHavenUniverse,
  loadCachedEntities,
  probeArkiv,
  type ArkivProbeResult,
} from "../kernel/arkiv";
import { DEFAULT_CONFIG, loadConfig, saveConfig, type HavenOsConfig } from "../kernel/config";
import { inspectGateToken, type DiscoveredWallet, type Eip1193Provider } from "../kernel/evm";
import {
  clearMediaCache,
  DEFAULT_MEDIA_CACHE_MAX_BYTES,
  getMediaCacheStats,
  type MediaCacheStats,
} from "../kernel/mediaCache";
import { useAccount, useConfig, useDisconnect } from "wagmi";
import { connect as wagmiConnect } from "wagmi/actions";
import { injectedConnector } from "../config/wagmi";
import { openWalletModal } from "../lib/reown";
import {
  buildGateDirectory,
  currentEpochNow,
  type GateDirectoryEntry,
  type GateTokenMetadata,
  type HavenEntity,
  type HavenGateRef,
} from "../kernel/protocol";
import { HavenOsBridgeHost, type TransferReport } from "../kernel/osBridgeHost";

export interface ActiveTransfer extends TransferReport {
  startedAt: number;
  updatedAt: number;
  rateBytesPerSec?: number;
}

export interface WalletState {
  address: string | null;
  chainId: number | null;
  walletName: string | null;
  watchOnly: boolean;
  provider: Eip1193Provider | null;
}

export interface HavenKernelValue {
  config: HavenOsConfig;
  updateConfig: (patch: Partial<HavenOsConfig>) => void;
  resetConfig: () => void;

  arkivProbe: ArkivProbeResult | null;
  entities: HavenEntity[];
  gates: GateDirectoryEntry[];
  loadingUniverse: boolean;
  scanStatus: string;
  scanError: string | null;
  refreshUniverse: () => Promise<HavenEntity[]>;
  clearLocalArkivCache: () => void;

  mediaCacheStats: MediaCacheStats;
  refreshMediaCacheStats: () => Promise<void>;
  clearLocalMediaCache: () => Promise<void>;

  transfers: ActiveTransfer[];
  reportTransfer: (report: TransferReport) => void;
  dismissTransfer: (id: string) => void;
  clearAllTransfers: () => void;

  wallet: WalletState;
  discoveredWallets: DiscoveredWallet[];
  connectWallet: (w?: DiscoveredWallet) => Promise<void>;
  setWatchAddress: (address: string) => void;
  disconnectWallet: () => void;

  unlockedKeys: UnlockedEpochEntry[];
  unlockingGateKey: string | null;
  unlockError: string | null;
  unlockGate: (gate: HavenGateRef, epoch?: number) => Promise<UnlockedEpochEntry>;
  findUnlockedKey: (gate?: HavenGateRef, epoch?: number) => UnlockedEpochEntry | undefined;
  forgetAllKeys: () => void;

  gateTokenMeta: Record<string, GateTokenMetadata>;
  checkingGates: boolean;
  inspectGate: (gate: HavenGateRef) => Promise<GateTokenMetadata>;
  getGateMeta: (gate?: HavenGateRef) => GateTokenMetadata | undefined;
  recheckGateMemberships: () => Promise<void>;
}

const HavenKernelContext = createContext<HavenKernelValue | null>(null);

export function HavenKernelProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<HavenOsConfig>(() => loadConfig());
  const [arkivProbe, setArkivProbe] = useState<ArkivProbeResult | null>(null);
  const [entities, setEntities] = useState<HavenEntity[]>(() => loadCachedEntities(config.arkivRpcUrl));
  const [loadingUniverse, setLoadingUniverse] = useState(false);
  const [scanStatus, setScanStatus] = useState("Ready");
  const [scanError, setScanError] = useState<string | null>(null);

  const [mediaCacheStats, setMediaCacheStats] = useState<MediaCacheStats>({
    count: 0,
    totalBytes: 0,
    maxBytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
  });
  const [transfers, setTransfers] = useState<ActiveTransfer[]>([]);
  const transferTimersRef = useRef<Map<string, number>>(new Map());

  const { address: wagmiAddress, chainId: wagmiChainId, isConnected: wagmiConnected, connector } = useAccount();
  const wagmiConfigNow = useConfig();
  const { disconnect } = useDisconnect();
  const [wallet, setWallet] = useState<WalletState>({
    address: null,
    chainId: null,
    walletName: null,
    watchOnly: false,
    provider: null,
  });
  // Reown is the single wallet source; keep the shape for bridge/consumers.
  const discoveredWallets: DiscoveredWallet[] = [];

  // Restored from this device's persisted keyring (see kernel/gateKeyring.ts):
  // a reload must not re-lock every folder the user already unlocked. The
  // VetKey SDK needed to materialize entries loads lazily, and only when
  // persisted entries actually exist — first-ever visits pay nothing.
  const [unlockedMap, setUnlockedMap] = useState<Record<string, UnlockedEpochEntry>>({});
  useEffect(() => {
    const entries = readPersistedGateKeyEntries();
    if (entries.length === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const { VetKey } = await import("@icp-sdk/vetkeys");
        if (cancelled) return;
        const restored = materializeGateKeyring(entries, (b) => VetKey.deserialize(b));
        // Fresh unlocks completed during the load win over restored entries.
        setUnlockedMap((prev) => ({ ...restored, ...prev }));
      } catch {
        // Keyring SDK failed to load: start locked; unlocking still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [unlockingGateKey, setUnlockingGateKey] = useState<string | null>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [gateTokenMeta, setGateTokenMeta] = useState<Record<string, GateTokenMetadata>>({});
  const [checkingGates, setCheckingGates] = useState(false);
  const gateTokenMetaRef = useRef(gateTokenMeta);
  gateTokenMetaRef.current = gateTokenMeta;

  const configRef = useRef(config);
  configRef.current = config;

  const walletRef = useRef(wallet);
  walletRef.current = wallet;

  // One signature prompt per gate at a time: a double-click (Explorer + Wallet
  // windows both offer Unlock) must not spawn two competing wallet prompts.
  const unlockInFlightRef = useRef<Map<string, Promise<UnlockedEpochEntry>>>(new Map());

  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;

  // Stats scans walk every cached record; bridge cache writes arrive in
  // bursts during playback, so coalesce bridge-triggered refreshes
  // (debounced, single-flight) while manual refreshes stay immediate.
  const statsTimerRef = useRef<number | null>(null);
  const statsInFlightRef = useRef(false);
  const statsDirtyRef = useRef(false);
  const runMediaCacheStats = useCallback(async () => {
    if (statsInFlightRef.current) {
      statsDirtyRef.current = true;
      return;
    }
    statsInFlightRef.current = true;
    try {
      setMediaCacheStats(await getMediaCacheStats());
    } finally {
      statsInFlightRef.current = false;
      if (statsDirtyRef.current) {
        statsDirtyRef.current = false;
        void runMediaCacheStats();
      }
    }
  }, []);
  const refreshMediaCacheStats = useCallback(async () => {
    if (statsTimerRef.current !== null) {
      window.clearTimeout(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    await runMediaCacheStats();
  }, [runMediaCacheStats]);
  const scheduleMediaCacheStatsRefresh = useCallback(() => {
    if (statsTimerRef.current !== null) return;
    statsTimerRef.current = window.setTimeout(() => {
      statsTimerRef.current = null;
      void runMediaCacheStats();
    }, 1500);
  }, [runMediaCacheStats]);

  const clearLocalMediaCache = useCallback(async () => {
    await clearMediaCache();
    await refreshMediaCacheStats();
  }, [refreshMediaCacheStats]);

  const dismissTransfer = useCallback((id: string) => {
    const existingTimer = transferTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      transferTimersRef.current.delete(id);
    }
    setTransfers((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearAllTransfers = useCallback(() => {
    for (const timer of transferTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    transferTimersRef.current.clear();
    setTransfers([]);
  }, []);

  const reportTransfer = useCallback(
    (report: TransferReport) => {
      const now = Date.now();
      const existingTimer = transferTimersRef.current.get(report.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        transferTimersRef.current.delete(report.id);
      }

      if (report.status === "cancelled" && !report.label) {
        setTransfers((prev) => prev.filter((t) => t.id !== report.id));
        return;
      }

      setTransfers((prev) => {
        const idx = prev.findIndex((t) => t.id === report.id);
        const prevEntry = idx >= 0 ? prev[idx] : undefined;
        const startedAt = prevEntry?.startedAt ?? now;
        const elapsedSec = Math.max(0.15, (now - startedAt) / 1000);
        const loaded = report.loaded ?? prevEntry?.loaded;
        const total = report.total ?? prevEntry?.total;
        const rateBytesPerSec =
          typeof loaded === "number" && loaded > 0 ? Math.round(loaded / elapsedSec) : prevEntry?.rateBytesPerSec;

        const nextEntry: ActiveTransfer = {
          ...prevEntry,
          ...report,
          label: report.label || prevEntry?.label || "Shared file",
          loaded,
          total,
          startedAt,
          updatedAt: now,
          rateBytesPerSec,
        };

        if (idx >= 0) {
          const copy = prev.slice();
          copy[idx] = nextEntry;
          return copy;
        }
        return [...prev, nextEntry];
      });

      if (report.status === "done" || report.status === "cancelled") {
        const delayMs = report.status === "done" ? 2200 : 1000;
        const timer = window.setTimeout(() => {
          transferTimersRef.current.delete(report.id);
          setTransfers((prev) => prev.filter((t) => t.id !== report.id));
        }, delayMs);
        transferTimersRef.current.set(report.id, timer);
      } else if (report.status === "error") {
        const timer = window.setTimeout(() => {
          transferTimersRef.current.delete(report.id);
          setTransfers((prev) => prev.filter((t) => t.id !== report.id));
        }, 6000);
        transferTimersRef.current.set(report.id, timer);
      }
    },
    [],
  );

  useEffect(() => {
    const timers = transferTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    void refreshMediaCacheStats();
    return () => {
      if (statsTimerRef.current !== null) {
        window.clearTimeout(statsTimerRef.current);
        statsTimerRef.current = null;
      }
    };
  }, [refreshMediaCacheStats]);

  // Sync wagmi/Reown account into wallet state (single source; watch-only wins).
  useEffect(() => {
    let cancelled = false;
    // Identity changed under us (account switch in the extension, reconnect as
    // someone else): keys unlocked by the previous wallet must not carry over.
    const prevAddress = walletRef.current.address;
    if (
      wagmiConnected &&
      wagmiAddress &&
      prevAddress &&
      prevAddress.toLowerCase() !== wagmiAddress.toLowerCase()
    ) {
      setUnlockedMap({});
      setGateTokenMeta({});
      setUnlockError(null);
    }
    if (wagmiConnected && wagmiAddress && connector) {
      const resolveProvider = (): Promise<unknown> => {
        if (typeof connector.getProvider === "function") {
          return Promise.resolve().then(() => connector.getProvider());
        }
        const injected = (window as unknown as { ethereum?: unknown }).ethereum ?? null;
        return Promise.resolve(injected);
      };

      resolveProvider()
        .then((provider) => {
          if (cancelled) return;
          setWallet((prev) =>
            // Peek-only wins for the SAME address it is peeking at, but an
            // explicit wallet connection for a different address is an
            // intentional switch — replace the peek instead of trapping the
            // user in view-only with a signing wallet connected.
            prev.watchOnly &&
            prev.address &&
            prev.address.toLowerCase() === wagmiAddress.toLowerCase()
              ? prev
              : {
                  address: wagmiAddress,
                  chainId: wagmiChainId ?? 1,
                  walletName: connector.name ?? "WalletConnect",
                  watchOnly: false,
                  provider: (provider as unknown as Eip1193Provider) ?? null,
                },
          );
        })
        .catch(() => {
          if (cancelled) return;
          setWallet((prev) =>
            prev.watchOnly &&
            prev.address &&
            prev.address.toLowerCase() === wagmiAddress.toLowerCase()
              ? prev
              : {
                  address: wagmiAddress,
                  chainId: wagmiChainId ?? 1,
                  walletName: connector.name ?? "WalletConnect",
                  watchOnly: false,
                  provider: null,
                },
          );
        });
    } else if (!wagmiConnected) {
      const prev = walletRef.current;
      if (!prev.watchOnly) {
        // Signing wallet went away (disconnect in modal/extension): its
        // unlocked keys and membership checks belong to that identity only.
        if (prev.address) {
          setUnlockedMap({});
          setGateTokenMeta({});
          setUnlockError(null);
        }
        setWallet({ address: null, chainId: null, walletName: null, watchOnly: false, provider: null });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [wagmiConnected, wagmiAddress, wagmiChainId, connector]);

  // Persist unlocks on this device as they change (disconnect/forget clear
  // the map, which persists as an empty keyring).
  useEffect(() => {
    persistGateKeyring(unlockedMap);
  }, [unlockedMap]);

  // Restored entries are bound to the wallet that unlocked them: once an
  // identity is known, drop anything unlocked by a different address so a
  // previous wallet's keys never carry into a new identity's session.
  useEffect(() => {
    if (!wallet.address) return;
    const owner = wallet.address.toLowerCase();
    setUnlockedMap((prev) => {
      const entries = Object.entries(prev).filter(([, e]) => e.unlockedBy.toLowerCase() === owner);
      return entries.length === Object.keys(prev).length
        ? prev
        : Object.fromEntries(entries);
    });
  }, [wallet.address]);

  const updateConfig = useCallback((patch: Partial<HavenOsConfig>) => {
    setConfig((prev) => {
      const next: HavenOsConfig = {
        ...prev,
        ...patch,
        appMounts: patch.appMounts ? { ...prev.appMounts, ...patch.appMounts } : prev.appMounts,
      };
      saveConfig(next);
      return next;
    });
  }, []);

  const resetConfig = useCallback(() => {
    saveConfig(DEFAULT_CONFIG);
    setConfig(DEFAULT_CONFIG);
  }, []);

  const refreshSeqRef = useRef(0);
  const refreshInFlightRef = useRef(false);
  const lastEntityCountRef = useRef<number | undefined>(undefined);
  const refreshUniverse = useCallback(async (): Promise<HavenEntity[]> => {
    // Overlapping refreshes (auto-probe on config change + manual Refresh +
    // bridge refresh requests) must not let a slower older scan overwrite
    // the newer result or its status line.
    const seq = ++refreshSeqRef.current;
    const isCurrent = () => seq === refreshSeqRef.current;
    const cfg = configRef.current;
    refreshInFlightRef.current = true;
    setLoadingUniverse(true);
    setScanError(null);
    setScanStatus("Looking for shared files…");
    try {
      const probe = await probeArkiv(cfg);
      if (!isCurrent()) return entitiesRef.current;
      if (typeof probe.entityCount === "number") lastEntityCountRef.current = probe.entityCount;
      setArkivProbe(probe);
      if (!probe.online) {
        setScanError("Can't reach the shared shelf right now — check your connection, then press Refresh.");
        setScanStatus("Can't reach the shelf right now");
        return entitiesRef.current;
      }
      const list = await fetchHavenUniverse(cfg, (msg) => {
        if (isCurrent()) setScanStatus(msg);
      });
      if (!isCurrent()) return entitiesRef.current;
      setEntities(list);
      setScanStatus(`${list.length} files listed`);
      return list;
    } catch (err) {
      if (!isCurrent()) return entitiesRef.current;
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(
        /dynamically imported|chunk|failed to fetch/i.test(msg)
          ? "Couldn't load part of the desktop — check your connection and press Refresh."
          : "Couldn't load the file shelf — check your connection and press Refresh.",
      );
      setScanStatus("Stopped looking — try Refresh");
      return entitiesRef.current;
    } finally {
      if (isCurrent()) {
        setLoadingUniverse(false);
        refreshInFlightRef.current = false;
      }
    }
  }, []);

  // Automatically probe & index Haven entities from Arkiv when RPC URL changes
  useEffect(() => {
    void refreshUniverse();
  }, [config.arkivRpcUrl, config.arkivApiKey, refreshUniverse]);

  // Freshness poll: the shelf changes while the desktop sits open (new posts,
  // songs and files shared by other people). A full rescan is a paged scan, so
  // poll only the cheap probe (block number + entity count) and rescan only
  // when the count actually changed. Paused while the tab is hidden or a scan
  // is already running; also rechecked when the tab becomes visible again.
  useEffect(() => {
    let cancelled = false;
    const checkFreshness = async () => {
      if (cancelled || document.hidden || refreshInFlightRef.current) return;
      try {
        const probe = await probeArkiv(configRef.current);
        if (cancelled || document.hidden || refreshInFlightRef.current) return;
        if (!probe.online || typeof probe.entityCount !== "number") return;
        const changed =
          lastEntityCountRef.current !== undefined && probe.entityCount !== lastEntityCountRef.current;
        lastEntityCountRef.current = probe.entityCount;
        setArkivProbe(probe);
        if (changed) void refreshUniverse();
      } catch {
        // Probe hiccup: the next tick retries; cached entities stay on screen.
      }
    };
    const timer = window.setInterval(() => void checkFreshness(), 60_000);
    const onVisible = () => {
      if (!document.hidden) void checkFreshness();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshUniverse]);

  // Reconnect recovery: when the browser comes back online (tunnel exit,
  // Wi-Fi drop, laptop sleep), rescan the shelf right away instead of
  // leaving the user on stale data until they find a Refresh button.
  useEffect(() => {
    const onOnline = () => {
      void refreshUniverse();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [refreshUniverse]);

  const clearLocalArkivCache = useCallback(() => {
    clearArkivCache();
    setEntities([]);
    setScanStatus("Saved files cleared");
  }, []);

  const connectWallet = useCallback(async () => {
    if (await openWalletModal()) return;
    // No WalletConnect project configured (local/fork builds): connect the
    // browser extension directly instead of failing outright. The boot
    // config's injected connector is the same instance this config holds
    // whenever the AppKit swap hasn't happened (no projectId ⇒ no swap).
    try {
      await wagmiConnect(wagmiConfigNow, { connector: injectedConnector });
    } catch {
      throw new Error("Couldn't connect a wallet here — install MetaMask/Rabby, or paste an address to peek instead.");
    }
  }, [wagmiConfigNow]);

  const setWatchAddress = useCallback((address: string) => {
    const clean = address.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) {
      throw new Error("That doesn't look like an address — it should start with 0x and be 42 characters.");
    }
    // Peeking at a different address must not inherit the previous wallet's keys.
    const prevAddress = walletRef.current.address;
    if (prevAddress && prevAddress.toLowerCase() !== clean.toLowerCase()) {
      setUnlockedMap({});
      setGateTokenMeta({});
      setUnlockError(null);
    }
    setWallet({
      address: clean,
      chainId: 1,
      walletName: "Peek-only address",
      watchOnly: true,
      provider: null,
    });
  }, []);

  const disconnectWallet = useCallback(() => {
    // Clear local identity first: wagmi disconnect alone leaves a peek-only
    // address (and any unlocked keys) stuck on screen with a dead button.
    setUnlockedMap({});
    setGateTokenMeta({});
    setUnlockError(null);
    setWallet({ address: null, chainId: null, walletName: null, watchOnly: false, provider: null });
    disconnect();
  }, [disconnect]);

  const findUnlockedKey = useCallback(
    (gate?: HavenGateRef, epoch?: number): UnlockedEpochEntry | undefined => {
      if (!gate) return undefined;
      const targetEpoch = epoch ?? gate.epoch ?? currentEpochNow();
      return (
        unlockedMap[epochKeyringId(gate, targetEpoch)] ??
        unlockedMap[epochKeyringId(gate, currentEpochNow())]
      );
    },
    [unlockedMap],
  );

  const unlockGate = useCallback(
    async (gate: HavenGateRef, epoch?: number): Promise<UnlockedEpochEntry> => {
      const existing = findUnlockedKey(gate, epoch);
      if (existing) return existing;
      const signingProvider = wallet.provider;
      const signingAddress = wallet.address;
      if (!signingAddress || !signingProvider || wallet.watchOnly) {
        throw new Error(
          "Connect a wallet that can sign (MetaMask, Rabby, etc.) — unlocking takes one signature and costs no gas.",
        );
      }
      const keyId = epochKeyringId(gate, epoch ?? gate.epoch ?? currentEpochNow());
      const inFlight = unlockInFlightRef.current.get(keyId);
      if (inFlight) return inFlight;
      setUnlockingGateKey(keyId);
      setUnlockError(null);
      const promise = (async () => {
        try {
          // Lazy: kernel/aol.ts (ICP agent + VetKD + fee-stream) is the heavy
          // chunk nobody needs until they actually unlock a folder.
          const { unlockGateEpochV3 } = await import("../kernel/aol.ts");
          const entry = await unlockGateEpochV3({
            config: configRef.current,
            gate,
            epoch,
            provider: signingProvider,
            evmAddress: signingAddress,
          });
          // Identity guard: disconnects/account switches clear the keyring,
          // but an unlock that was in flight during the switch would
          // otherwise resurrect the previous wallet's keys afterwards.
          const nowWallet = walletRef.current;
          if (
            nowWallet.watchOnly ||
            !nowWallet.address ||
            nowWallet.address.toLowerCase() !== signingAddress.toLowerCase()
          ) {
            throw new Error("Your wallet changed while unlocking — try again.");
          }
          setUnlockedMap((prev) => ({ ...prev, [entry.cacheKey]: entry }));
          return entry;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setUnlockError(msg);
          throw err;
        } finally {
          unlockInFlightRef.current.delete(keyId);
          setUnlockingGateKey((cur) => (cur === keyId ? null : cur));
        }
      })();
      unlockInFlightRef.current.set(keyId, promise);
      return promise;
    },
    [findUnlockedKey, wallet],
  );

  const forgetAllKeys = useCallback(() => {
    setUnlockedMap({});
    setUnlockError(null);
  }, []);

  const gateMetaId = useCallback(
    (gate: HavenGateRef, addr?: string | null) =>
      `${gate.chainId}:${gate.tokenAddress.toLowerCase()}:${gate.threshold}:${(addr ?? "anon").toLowerCase()}`,
    [],
  );

  const getGateMeta = useCallback(
    (gate?: HavenGateRef): GateTokenMetadata | undefined => {
      if (!gate) return undefined;
      return gateTokenMeta[gateMetaId(gate, wallet.address)];
    },
    [gateTokenMeta, gateMetaId, wallet.address],
  );

  const inspectGate = useCallback(
    async (gate: HavenGateRef, force = false): Promise<GateTokenMetadata> => {
      const id = gateMetaId(gate, wallet.address);
      const cached = gateTokenMetaRef.current[id];
      if (!force && cached && Date.now() - cached.fetchedAt < 60_000) return cached;
      const meta = await inspectGateToken(
        gate.chainId,
        gate.tokenAddress,
        gate.threshold,
        wallet.address ?? undefined,
      );
      setGateTokenMeta((prev) => ({ ...prev, [id]: meta }));
      return meta;
    },
    [gateMetaId, wallet.address],
  );

  const gates = useMemo(() => buildGateDirectory(entities), [entities]);
  const unlockedKeys = useMemo(() => Object.values(unlockedMap), [unlockedMap]);

  // Gate inspections fan out to public RPCs (4 reads per gate): batch them
  // 4 gates at a time instead of firing every gated folder in parallel,
  // which on a large shelf self-inflicts rate limiting at startup/recheck.
  const inspectGatesBatched = useCallback(
    async (list: GateDirectoryEntry[], force = false) => {
      for (let i = 0; i < list.length; i += 4) {
        await Promise.allSettled(list.slice(i, i + 4).map((g) => inspectGate(g.gate!, force)));
      }
    },
    [inspectGate],
  );

  const recheckGateMemberships = useCallback(async () => {
    const gated = gates.filter((g) => g.gate && !g.isPublic);
    if (gated.length === 0) return;
    setCheckingGates(true);
    try {
      await inspectGatesBatched(gated, true);
    } finally {
      setCheckingGates(false);
    }
  }, [gates, inspectGatesBatched]);

  // Automatically resolve token metadata & connected/watch wallet DAO membership for every discovered gate
  useEffect(() => {
    const gated = gates.filter((g) => g.gate && !g.isPublic);
    if (gated.length === 0) return;
    let cancelled = false;
    setCheckingGates(true);
    inspectGatesBatched(gated).finally(() => {
      if (!cancelled) setCheckingGates(false);
    });
    return () => {
      cancelled = true;
    };
  }, [gates, wallet.address, inspectGatesBatched]);

  const value = useMemo<HavenKernelValue>(
    () => ({
      config,
      updateConfig,
      resetConfig,
      arkivProbe,
      entities,
      gates,
      loadingUniverse,
      scanStatus,
      scanError,
      refreshUniverse,
      clearLocalArkivCache,
      mediaCacheStats,
      refreshMediaCacheStats,
      clearLocalMediaCache,
      transfers,
      reportTransfer,
      dismissTransfer,
      clearAllTransfers,
      wallet,
      discoveredWallets,
      connectWallet,
      setWatchAddress,
      disconnectWallet,
      unlockedKeys,
      unlockingGateKey,
      unlockError,
      unlockGate,
      findUnlockedKey,
      forgetAllKeys,
      gateTokenMeta,
      checkingGates,
      inspectGate,
      getGateMeta,
      recheckGateMemberships,
    }),
    [
      config,
      updateConfig,
      resetConfig,
      arkivProbe,
      entities,
      gates,
      loadingUniverse,
      scanStatus,
      scanError,
      refreshUniverse,
      clearLocalArkivCache,
      mediaCacheStats,
      refreshMediaCacheStats,
      clearLocalMediaCache,
      transfers,
      reportTransfer,
      dismissTransfer,
      clearAllTransfers,
      wallet,
      discoveredWallets,
      connectWallet,
      setWatchAddress,
      disconnectWallet,
      unlockedKeys,
      unlockingGateKey,
      unlockError,
      unlockGate,
      findUnlockedKey,
      forgetAllKeys,
      gateTokenMeta,
      checkingGates,
      inspectGate,
      getGateMeta,
      recheckGateMemberships,
    ],
  );

  // Cross-site Haven OS Bridge Host (haven-os:v1) for embedded & *.pinme.dev iframes
  const bridgeHostRef = useRef<HavenOsBridgeHost | null>(null);
  const latestBridgeStateRef = useRef({
    wallet,
    config,
    unlockedKeys,
    entities,
    connectWallet,
    unlockGate,
    refreshUniverse,
    refreshMediaCacheStats,
    scheduleMediaCacheStatsRefresh,
    reportTransfer,
  });
  latestBridgeStateRef.current = {
    wallet,
    config,
    unlockedKeys,
    entities,
    connectWallet,
    unlockGate,
    refreshUniverse,
    refreshMediaCacheStats,
    scheduleMediaCacheStatsRefresh,
    reportTransfer,
  };

  useEffect(() => {
    const host = new HavenOsBridgeHost({
      getWallet: () => latestBridgeStateRef.current.wallet,
      connectWallet: () => latestBridgeStateRef.current.connectWallet(),
      getConfig: () => latestBridgeStateRef.current.config,
      getUnlockedKeys: () => latestBridgeStateRef.current.unlockedKeys,
      unlockGate: (gate, epoch) => latestBridgeStateRef.current.unlockGate(gate, epoch),
      getEntities: () => latestBridgeStateRef.current.entities,
      refreshEntities: () => latestBridgeStateRef.current.refreshUniverse(),
      onMediaCacheChanged: () => latestBridgeStateRef.current.scheduleMediaCacheStatsRefresh(),
      onTransferReport: (report) => latestBridgeStateRef.current.reportTransfer(report),
    });
    host.start();
    bridgeHostRef.current = host;
    return () => {
      host.stop();
      bridgeHostRef.current = null;
    };
  }, []);

  useEffect(() => {
    bridgeHostRef.current?.broadcast("accountsChanged", wallet.address ? [wallet.address] : []);
  }, [wallet.address]);

  useEffect(() => {
    if (wallet.chainId != null) {
      bridgeHostRef.current?.broadcast("chainChanged", `0x${wallet.chainId.toString(16)}`);
    }
  }, [wallet.chainId]);

  useEffect(() => {
    bridgeHostRef.current?.broadcast("configChanged", {
      arkivNetworkName: config.arkivNetworkName,
      arkivRpcUrl: config.arkivRpcUrl,
      ipfsGateway: config.ipfsGateway,
      havenAolCanisterId: config.havenAolCanisterId,
      icpHost: config.icpHost,
    });
  }, [
    config.arkivNetworkName,
    config.arkivRpcUrl,
    config.ipfsGateway,
    config.havenAolCanisterId,
    config.icpHost,
  ]);

  useEffect(() => {
    bridgeHostRef.current?.broadcast(
      "keyringChanged",
      unlockedKeys.map((k) => ({
        gateKey: k.gateKey,
        cacheKey: k.cacheKey,
        chainVariant: k.chainVariant,
        tokenAddress: k.tokenAddress,
        threshold: k.threshold,
        epoch: k.epoch,
      })),
    );
  }, [unlockedKeys]);

  useEffect(() => {
    // Lightweight payload on purpose: the full entity list is a multi-MB
    // structured clone per iframe per scan, and every framed app that cares
    // already re-pulls via haven_getEntities on this event (tunes/bay/trade
    // ignore the payload; boards/FeetOnFire don't subscribe at all).
    bridgeHostRef.current?.broadcast("entitiesChanged", { count: entities.length });
  }, [entities]);

  return <HavenKernelContext.Provider value={value}>{children}</HavenKernelContext.Provider>;
}

export function useHavenKernel(): HavenKernelValue {
  const ctx = useContext(HavenKernelContext);
  if (!ctx) throw new Error("useHavenKernel must be used within HavenKernelProvider");
  return ctx;
}
