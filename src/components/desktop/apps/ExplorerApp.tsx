import { useEffect, useMemo, useRef, useState } from "react";
import { APP_CATALOG } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { plainErrorMessage } from "../../../lib/plainError";
import { epochKeyringId } from "../../../kernel/gateKeyring";
import { copyTextToClipboard } from "../../../lib/copyText";
import type { WindowInstance } from "../../../hooks/useWindowManager";
import {
  CHAINS,
  classifyGateStanding,
  computeNewEntities,
  currentEpochNow,
  formatBytes,
  formatTokenAmount,
  getCompatibleApps,
  nextSeenSnapshot,
  parseSeenEntitiesSnapshot,
  partitionGatesByStanding,
  shortAddress,
  shortKey,
  type GateDirectoryEntry,
  type HavenEntity,
  type SeenEntitiesSnapshot,
} from "../../../kernel/protocol";

type FilterKind = "all" | "my-uploads" | "gate" | "group";
type AuthorScope = "all" | "verified" | "peers" | "mine";

/** Rows rendered at once; the shelf can hold thousands of files, the DOM cannot. */
const ROW_PAGE = 250;

function friendlyKind(mimeType: string, grp: string): string {
  if (mimeType.startsWith("video/") || grp.includes(".video.")) return "Video";
  if (mimeType.startsWith("audio/") || grp.includes(".audio.")) return "Music";
  if (mimeType.startsWith("image/") || grp.includes(".image.")) return "Picture";
  if (grp.includes(".board.")) return "Post";
  if (grp.includes("dance") || grp.includes(".game.")) return "Dance pack";
  if (grp.includes(".file.")) return "File";
  return "File";
}

function isMineFromEntity(entity: HavenEntity, myAddrLower: string | null): string {
  return myAddrLower && entity.owner.toLowerCase() === myAddrLower ? "you" : shortAddress(entity.owner);
}

const EXPLORER_UI_STORAGE_KEY = "haven-os:explorer-state:v1";
const SEEN_ENTITIES_STORAGE_KEY = "haven-os:seen-entities:v1";

interface ExplorerUiState {
  filterKind: FilterKind;
  filterValue: string;
  authorScope: AuthorScope;
  search: string;
  sortMode: "newest" | "oldest" | "name";
  selectedKey: string | null;
}

function loadExplorerUiState(): Partial<ExplorerUiState> {
  try {
    const raw = localStorage.getItem(EXPLORER_UI_STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<ExplorerUiState>;
    const out: Partial<ExplorerUiState> = {};
    if (p.filterKind === "all" || p.filterKind === "my-uploads" || p.filterKind === "gate" || p.filterKind === "group") {
      out.filterKind = p.filterKind;
    }
    if (typeof p.filterValue === "string") out.filterValue = p.filterValue.slice(0, 200);
    if (p.authorScope === "all" || p.authorScope === "verified" || p.authorScope === "peers" || p.authorScope === "mine") {
      out.authorScope = p.authorScope;
    }
    if (typeof p.search === "string") out.search = p.search.slice(0, 200);
    if (p.sortMode === "newest" || p.sortMode === "oldest" || p.sortMode === "name") {
      out.sortMode = p.sortMode;
    }
    if (typeof p.selectedKey === "string") out.selectedKey = p.selectedKey.slice(0, 200);
    return out;
  } catch {
    return {};
  }
}

function loadSeenSnapshot(): SeenEntitiesSnapshot | null {
  try {
    return parseSeenEntitiesSnapshot(localStorage.getItem(SEEN_ENTITIES_STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveSeenSnapshot(snap: SeenEntitiesSnapshot): void {
  try {
    localStorage.setItem(SEEN_ENTITIES_STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // ignore quota/unavailable storage
  }
}

/** Plain kind name for a file group, for the inspector line. */
function plainKind(grp: string): string {
  if (grp.includes("audio")) return "song";
  if (grp.includes("video")) return "video";
  if (grp.includes("image")) return "picture";
  if (grp.includes("board")) return "post";
  if (grp.includes("dance") || grp.includes("game")) return "dance pack";
  return "file";
}

export default function ExplorerApp({ window: win }: { window: WindowInstance }) {
  const { openWith, windowManager } = useDesktop();
  const {
    entities,
    gates,
    loadingUniverse,
    checkingGates,
    scanStatus,
    scanError,
    refreshUniverse,
    getGateMeta,
    recheckGateMemberships,
    wallet,
    findUnlockedKey,
    unlockGate,
    unlockingGateKey,
  } = useHavenKernel();

  // Returning users resume their last Explorer view (filter/search/sort);
  // an explicit deep link still wins via the launchParams effect below.
  const [persistedUi] = useState<Partial<ExplorerUiState>>(() => loadExplorerUiState());
  const [filterKind, setFilterKind] = useState<FilterKind>(
    win.launchParams?.gateKey ? "gate" : persistedUi.filterKind ?? "all",
  );
  const [filterValue, setFilterValue] = useState<string>(
    win.launchParams?.gateKey ?? persistedUi.filterValue ?? "",
  );
  const [authorScope, setAuthorScope] = useState<AuthorScope>(persistedUi.authorScope ?? "all");
  const [search, setSearch] = useState(persistedUi.search ?? "");
  const searchRef = useRef<HTMLInputElement | null>(null);

  // '/' jumps to the filter box (unless already typing somewhere, or this
  // window isn't the active one — mounted-but-background windows must not
  // steal keystrokes from the window the user is actually in).
  const explorerActiveRef = useRef(true);
  useEffect(() => {
    explorerActiveRef.current = windowManager.activeWindowId === win.id;
  }, [windowManager.activeWindowId, win.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!explorerActiveRef.current) return;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        (t instanceof HTMLElement && t.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [sortMode, setSortMode] = useState<"newest" | "oldest" | "name">(persistedUi.sortMode ?? "newest");
  const [selectedKey, setSelectedKey] = useState<string | null>(
    win.launchParams?.entityKey ?? persistedUi.selectedKey ?? null,
  );

  // Debounced save of the Explorer view state (see persistedUi above).
  useEffect(() => {
    const write = () => {
      try {
        localStorage.setItem(
          EXPLORER_UI_STORAGE_KEY,
          JSON.stringify({ filterKind, filterValue, authorScope, search, sortMode, selectedKey }),
        );
      } catch {
        // ignore quota/unavailable storage
      }
    };
    const t = window.setTimeout(write, 300);
    window.addEventListener("pagehide", write);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pagehide", write);
    };
  }, [filterKind, filterValue, authorScope, search, sortMode, selectedKey]);

  // "New since your last visit": snapshot taken at mount; the live baseline
  // is rewritten when this window closes (or the badge is clicked), so the
  // badge counts only what arrived while you were away.
  const [seenSnapshot, setSeenSnapshot] = useState<SeenEntitiesSnapshot | null>(() =>
    loadSeenSnapshot(),
  );
  const entitiesForSeenRef = useRef(entities);
  entitiesForSeenRef.current = entities;
  useEffect(() => {
    // Baseline writes on window close (unmount) AND on pagehide: closing the
    // tab without closing Explorer still counts as "seen up to here".
    const flush = () =>
      saveSeenSnapshot(nextSeenSnapshot(entitiesForSeenRef.current.map((e) => e.key)));
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const newEntities = useMemo(
    () => computeNewEntities(entities, seenSnapshot),
    [entities, seenSnapshot],
  );
  const markAllSeen = () => {
    const snap = nextSeenSnapshot(entities.map((e) => e.key));
    saveSeenSnapshot(snap);
    setSeenSnapshot(snap);
  };

  // Table scroll position per filter, restored after a reload/remount once
  // rows exist (best-effort; row paging still clamps to what's rendered).
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollKey = `haven-os:explorer-scroll:${filterKind}:${filterValue}`;
  const scrollRestoredForRef = useRef<string | null>(null);
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    let t: number | undefined;
    const save = () => {
      try {
        sessionStorage.setItem(scrollKey, String(Math.round(el.scrollTop)));
      } catch {
        // ignore unavailable storage
      }
    };
    const onScroll = () => {
      window.clearTimeout(t);
      t = window.setTimeout(save, 200);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
      window.clearTimeout(t);
      save();
    };
  }, [scrollKey]);
  useEffect(() => {
    if (scrollRestoredForRef.current === scrollKey || entities.length === 0) return;
    const el = tableScrollRef.current;
    if (!el) return;
    scrollRestoredForRef.current = scrollKey;
    let saved = 0;
    try {
      const v = Number(sessionStorage.getItem(scrollKey));
      saved = Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      saved = 0;
    }
    if (saved <= 0 || el.scrollTop > 0) return;
    let cancelled = false;
    let tries = 0;
    const userMoved = () => {
      cancelled = true;
    };
    window.addEventListener("wheel", userMoved, { passive: true });
    window.addEventListener("touchmove", userMoved, { passive: true });
    const timer = window.setInterval(() => {
      if (cancelled || tries++ > 30) {
        window.clearInterval(timer);
        return;
      }
      const max = el.scrollHeight - el.clientHeight;
      el.scrollTop = Math.min(saved, Math.max(0, max));
      if (Math.abs(el.scrollTop - saved) < 8) window.clearInterval(timer);
    }, 100);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("wheel", userMoved);
      window.removeEventListener("touchmove", userMoved);
    };
  }, [scrollKey, entities.length]);
  const [visibleCount, setVisibleCount] = useState(ROW_PAGE);

  // A new filter/search/sort starts again from the first page of rows.
  useEffect(() => {
    setVisibleCount(ROW_PAGE);
  }, [filterKind, filterValue, authorScope, search, sortMode]);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  useEffect(() => {
    if (win.launchParams?.gateKey) {
      setFilterKind("gate");
      setFilterValue(win.launchParams.gateKey);
    }
    if (win.launchParams?.entityKey) {
      setSelectedKey(win.launchParams.entityKey);
    }
  }, [win.launchParams?.gateKey, win.launchParams?.entityKey]);

  const myAddrLower = wallet.address?.toLowerCase() ?? null;

  const myUploadsCount = useMemo(
    () => (myAddrLower ? entities.filter((e) => e.owner.toLowerCase() === myAddrLower).length : 0),
    [entities, myAddrLower],
  );

  const { myDaos, lockedDaos, publicDrives } = useMemo(
    () =>
      partitionGatesByStanding(
        gates,
        (g) => getGateMeta(g.gate),
        (g) => Boolean(g.gate && findUnlockedKey(g.gate)),
      ),
    [gates, getGateMeta, findUnlockedKey],
  );

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entities) counts.set(e.grp, (counts.get(e.grp) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [entities]);

  const filtered = useMemo(() => {
    let list = entities;
    if (filterKind === "my-uploads") {
      list = myAddrLower ? list.filter((e) => e.owner.toLowerCase() === myAddrLower) : [];
    } else if (filterKind === "gate" && filterValue) {
      list = list.filter((e) => e.gateKey === filterValue);
    } else if (filterKind === "group" && filterValue) {
      list = list.filter((e) => e.grp === filterValue);
    }

    if (authorScope === "verified") {
      list = list.filter((e) => e.hasAttestation);
    } else if (authorScope === "peers" && myAddrLower) {
      list = list.filter((e) => e.owner.toLowerCase() !== myAddrLower);
    } else if (authorScope === "mine") {
      list = myAddrLower ? list.filter((e) => e.owner.toLowerCase() === myAddrLower) : [];
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.grp.toLowerCase().includes(q) ||
          e.key.toLowerCase().includes(q) ||
          e.owner.toLowerCase().includes(q) ||
          (e.board?.toLowerCase().includes(q) ?? false),
      );
    }
    const sorted = [...list];
    if (sortMode === "oldest") sorted.sort((a, b) => a.createdAt - b.createdAt);
    else if (sortMode === "name") sorted.sort((a, b) => a.title.localeCompare(b.title));
    else sorted.sort((a, b) => b.createdAt - a.createdAt);
    return sorted;
  }, [entities, filterKind, filterValue, authorScope, myAddrLower, search, sortMode]);

  const visibleRows = filtered.slice(0, visibleCount);

  const jumpToRow = (nextIdx: number) => {
    const next = filtered[nextIdx];
    if (!next) return;
    setSelectedKey(next.key);
    if (nextIdx >= visibleCount) setVisibleCount(nextIdx + 1);
    requestAnimationFrame(() => {
      document
        .querySelectorAll<HTMLElement>("[data-row-key]")
        .forEach((el) => {
          if (el.dataset.rowKey === next.key) el.focus({ preventScroll: false });
        });
    });
  };

  const selectedEntity: HavenEntity | null =
    filtered.find((e) => e.key === selectedKey) ?? filtered[0] ?? null;

  // Roving tabindex: one Tab stop for the whole grid (the selected row, or
  // the first visible row when the selection is beyond the rendered window);
  // arrows/Home/End/PgUp/PgDn move focus + selection via jumpToRow.
  const tabbableRowKey =
    selectedEntity && visibleRows.some((r) => r.key === selectedEntity.key)
      ? selectedEntity.key
      : visibleRows[0]?.key;

  const selectedGateEntry: GateDirectoryEntry | undefined =
    filterKind === "gate" ? gates.find((g) => g.gateKey === filterValue) : undefined;

  const activeGate = selectedGateEntry?.gate ?? selectedEntity?.gate;
  const activeGateMeta = getGateMeta(activeGate);
  const activeGateUnlocked = activeGate ? findUnlockedKey(activeGate, activeGate.epoch) : undefined;
  const isUnlockingActive = activeGate
    ? unlockingGateKey === epochKeyringId(activeGate, activeGate.epoch ?? currentEpochNow())
    : false;

  // Live mirror of the folder being viewed, so an unlock completing after
  // the user switched folders doesn't announce in the wrong inspector.
  const activeGateKeyRef = useRef("");
  activeGateKeyRef.current = selectedGateEntry?.gateKey ?? selectedEntity?.gateKey ?? "";

  // Enter / double-click on a row: open its primary app — unless the file is
  // locked and its folder isn't unlocked yet, where opening the app just hits
  // a wall. Point at the Unlock button in the inspector instead.
  const openEntityPrimary = (entity: HavenEntity) => {
    const compat = getCompatibleApps(entity).filter((a) => a !== "explorer");
    const primary = compat[0];
    if (!primary) return;
    const locked =
      entity.sealedMask > 0 &&
      Boolean(entity.gate) &&
      !findUnlockedKey(entity.gate, entity.gate?.epoch);
    if (locked) {
      setSelectedKey(entity.key);
      setActionMsg(
        "🔒 This file is in a locked folder — unlock it once (button below) and it opens everywhere, including here.",
      );
      return;
    }
    openWith(primary, {
      gateKey: entity.gateKey,
      entityKey: entity.key,
      ...(primary === "haven-trade" ? { tab: "mint" } : {}),
    });
  };

  const handleUnlock = async () => {
    if (!activeGate) return;
    const startedFor = activeGateKeyRef.current;
    setActionMsg("Asking your wallet to unlock this folder — one signature…");
    try {
      await unlockGate(activeGate, activeGate.epoch);
      if (activeGateKeyRef.current === startedFor) {
        setActionMsg(
          "Unlocked! Files in this folder now open everywhere on this desktop.",
        );
      }
    } catch (err) {
      if (activeGateKeyRef.current === startedFor) {
        setActionMsg(plainErrorMessage(err));
      }
    }
  };

  const renderDriveButton = (g: GateDirectoryEntry) => {
    const meta = getGateMeta(g.gate);
    const unlocked = Boolean(g.gate && findUnlockedKey(g.gate));
    const standing = classifyGateStanding(g, meta, unlocked);
    const chainTag = g.gate ? CHAINS[g.gate.chainId]?.shortName ?? g.gate.chainId : "Open";
    const label = g.isPublic
      ? "Open to everyone"
      : meta && meta.symbol !== "TOKEN"
        ? `${meta.symbol} (need ${g.gate?.threshold}+)`
        : `${g.slug} (≥${g.gate?.threshold ?? 1})`;
    const icon =
      standing === "public"
        ? "📂"
        : standing === "member-unlocked"
          ? "🔓"
          : standing === "member-eligible"
            ? "🔑"
            : "🔒";

    return (
      <button
        key={g.gateKey}
        type="button"
        className="sidebar-item"
        data-active={filterKind === "gate" && filterValue === g.gateKey}
        aria-current={filterKind === "gate" && filterValue === g.gateKey ? "true" : undefined}
        onClick={() => {
          setFilterKind("gate");
          setFilterValue(g.gateKey);
        }}
        title={`${label} • ${g.uniqueUploaders.length} uploader${g.uniqueUploaders.length === 1 ? "" : "s"} • ${g.entities.length} file${g.entities.length === 1 ? "" : "s"}`}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {icon} {label}
        </span>
        <span className="badge mono">
          {chainTag}·{g.entities.length}
        </span>
      </button>
    );
  };

  const addressBar =
    filterKind === "all"
      ? "📁 All files"
      : filterKind === "my-uploads"
        ? `👤 My uploads${wallet.address ? ` — ${shortAddress(wallet.address)}` : ""}`
        : filterKind === "gate"
          ? `📂 ${selectedGateEntry?.title ?? filterValue}`
          : `🏷️ ${friendlyKind("", filterValue)}`;

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <button
          type="button"
          className="w98-button w98-button-sm"
          disabled={loadingUniverse}
          onClick={() => void refreshUniverse()}
        >
          {loadingUniverse ? "Looking…" : "🔄 Refresh"}
        </button>
        <button
          type="button"
          className="w98-button w98-button-sm"
          disabled={checkingGates}
          onClick={() => {
            if (!wallet.address) {
              setActionMsg("Connect your wallet (or peek at an address) first — folder checks compare against your token balances.");
              return;
            }
            void recheckGateMemberships();
          }}
          title="Re-check your token balances for every folder"
        >
          {checkingGates ? "Checking…" : "🪪 Check my folders"}
        </button>
        {newEntities.length > 0 && (
          <button
            type="button"
            className="badge badge-ok"
            style={{ cursor: "pointer", fontSize: 11 }}
            title="Files added since your last visit — click to mark all seen"
            onClick={markAllSeen}
          >
            ✨ {newEntities.length} new since your last visit
          </button>
        )}
        <div className="w98-field mono" style={{ flex: 1, minWidth: 160 }}>
          {addressBar}
        </div>
        <input
          ref={searchRef}
          type="search"
          className="w98-field"
          style={{ width: 165 }}
          placeholder="Search title or owner…  ( / )"
          aria-label="Filter files"
          aria-keyshortcuts="/"
          enterKeyHint="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11 }}>
          Sort
          <select
            className="w98-field"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as "newest" | "oldest" | "name")}
            aria-label="Sort files"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name A–Z</option>
          </select>
        </label>
      </div>

      <div className="app-split">
        {/* Left Navigation Tree: My Uploads + My Shared DataDAOs + Locked DataDAOs + Public Commons */}
        <aside className="app-sidebar">
          <div className="sidebar-section-title">My Computer</div>
          <button
            type="button"
            className="sidebar-item"
            data-active={filterKind === "all"}
            aria-current={filterKind === "all" ? "true" : undefined}
            onClick={() => {
              setFilterKind("all");
              setFilterValue("");
            }}
          >
            <span>💻 All Files</span>
            <span className="badge mono">{entities.length}</span>
          </button>
          <button
            type="button"
            className="sidebar-item"
            data-active={filterKind === "my-uploads"}
            aria-current={filterKind === "my-uploads" ? "true" : undefined}
            onClick={() => {
              setFilterKind("my-uploads");
              setFilterValue("");
            }}
          >
            <span>👤 My Uploads</span>
            <span className="badge mono">{myUploadsCount}</span>
          </button>

          <div className="sidebar-section-title">
            🌐 Folders I Can Open ({myDaos.length})
          </div>
          {myDaos.length > 0 ? (
            myDaos.map(renderDriveButton)
          ) : (
            <div style={{ padding: "4px 8px 6px", fontSize: 10, opacity: 0.72, lineHeight: 1.35 }}>
              {wallet.address
                ? checkingGates
                  ? "Checking your tokens…"
                  : "No folders matched your wallet yet. Browsing the open folders below still works."
                : "Connect your wallet to see folders you can open — or just browse the open ones below."}
            </div>
          )}

          <div className="sidebar-section-title">
            🔒 Locked Folders ({lockedDaos.length})
          </div>
          {lockedDaos.map(renderDriveButton)}

          <div className="sidebar-section-title">
            📂 Open Folders ({publicDrives.length})
          </div>
          {publicDrives.map(renderDriveButton)}

          <div className="sidebar-section-title">Kinds of Files</div>
          {groups.map(([grp, count]) => (
            <button
              key={grp}
              type="button"
              className="sidebar-item"
              data-active={filterKind === "group" && filterValue === grp}
              aria-current={filterKind === "group" && filterValue === grp ? "true" : undefined}
              onClick={() => {
                setFilterKind("group");
                setFilterValue(grp);
              }}
            >
              <span title={grp} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                {friendlyKind("", grp)}
              </span>
              <span className="badge mono">{count}</span>
            </button>
          ))}
        </aside>

        {/* Right pane: Shared Folder Header + Entity table + Open With Inspector */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
          {scanError && (
            <div style={{ padding: "6px 8px", background: "#fff3cd", color: "#5c3d00", fontSize: 11 }}>
              ⚠ {scanError}
            </div>
          )}

          {/* Shared DataDAO Folder Banner */}
          {selectedGateEntry && (
            <div
              style={{
                padding: "7px 10px",
                borderBottom: "1px solid var(--theme-border-dark)",
                background: "var(--theme-surface)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <div>
                  <strong>
                    {selectedGateEntry.isPublic
                      ? "📂 Open Folder — anyone can read this"
                      : `🌐 Shared Folder: ${activeGateMeta?.name ?? selectedGateEntry.title} (${activeGateMeta?.symbol ?? "TOKEN"})`}
                  </strong>
                  <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>
                    {selectedGateEntry.gate
                      ? `Needs at least ${selectedGateEntry.gate.threshold} ${activeGateMeta?.symbol ?? "tokens"} — on ${CHAINS[selectedGateEntry.gate.chainId]?.name ?? selectedGateEntry.gate.chainId}`
                      : "Open to everyone — no token needed"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                  <span className="badge mono">
                    👥 {selectedGateEntry.uniqueUploaders.length} people share here
                  </span>
                  <span className="badge mono">
                    ✓ {selectedGateEntry.attestedCount} member-checked
                  </span>
                  {selectedGateEntry.gate && activeGateMeta?.isHolder === true && (
                    <span className="badge badge-ok">
                      ✓ You&apos;re a member ({formatTokenAmount(activeGateMeta.userBalance, activeGateMeta.decimals)}{" "}
                      {activeGateMeta.symbol})
                    </span>
                  )}
                  {selectedGateEntry.gate && activeGateMeta?.isHolder === false && (
                    <span className="badge badge-err">
                      🔒 Not a member yet — you have {formatTokenAmount(activeGateMeta.userBalance, activeGateMeta.decimals)}
                    </span>
                  )}
                  {selectedGateEntry.gate && !activeGateUnlocked && (
                    <button
                      type="button"
                      className="w98-button w98-button-sm w98-button-primary"
                      disabled={isUnlockingActive}
                      onClick={() => void handleUnlock()}
                    >
                      {isUnlockingActive ? "Unlocking…" : "🔑 Unlock this folder once"}
                    </button>
                  )}
                  {activeGateUnlocked && (
                    <span className="badge badge-ok">🔓 Unlocked on this device</span>
                  )}
                </div>
              </div>

              <div role="group" aria-label="Show files by" style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap", fontSize: 11 }}>
                <span style={{ opacity: 0.75 }}>Show:</span>
                {(
                  [
                    ["all", "Everyone's files"],
                    ["verified", "✓ Member-checked only"],
                    ["peers", "👥 Other people"],
                    ["mine", "👤 Only mine"],
                  ] as [AuthorScope, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`w98-button w98-button-sm ${authorScope === id ? "w98-button-primary" : ""}`}
                    aria-pressed={authorScope === id}
                    onClick={() => setAuthorScope(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={tableScrollRef} style={{ flex: 1, minHeight: 0, overflow: "auto", background: "var(--theme-surface-variant)" }}>
            <table className="data-table explorer-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Shared by</th>
                  <th>Kind</th>
                  <th>Size</th>
                  <th>Access</th>
                  <th>Open With</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((entity) => {
                  const compat = getCompatibleApps(entity).filter((a) => a !== "explorer");
                  const isMine = Boolean(myAddrLower && entity.owner.toLowerCase() === myAddrLower);
                  return (
                    <tr
                      key={entity.key}
                      data-row-key={entity.key}
                      data-selected={selectedEntity?.key === entity.key}
                      tabIndex={entity.key === tabbableRowKey ? 0 : -1}
                      onKeyDown={(e) => {
                        const idx = filtered.findIndex((en) => en.key === entity.key);
                        if (e.key === "Enter") {
                          e.preventDefault();
                          openEntityPrimary(entity);
                        } else if (e.key === " ") {
                          e.preventDefault();
                          setSelectedKey(entity.key);
                        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          jumpToRow(
                            e.key === "ArrowDown"
                              ? Math.min(idx + 1, filtered.length - 1)
                              : Math.max(idx - 1, 0),
                          );
                        } else if (e.key === "Home") {
                          e.preventDefault();
                          jumpToRow(0);
                        } else if (e.key === "End") {
                          e.preventDefault();
                          jumpToRow(filtered.length - 1);
                        } else if (e.key === "PageDown") {
                          e.preventDefault();
                          jumpToRow(Math.min(idx + 10, filtered.length - 1));
                        } else if (e.key === "PageUp") {
                          e.preventDefault();
                          jumpToRow(Math.max(idx - 10, 0));
                        }
                      }}
                      onClick={() => setSelectedKey(entity.key)}
                      onDoubleClick={() => openEntityPrimary(entity)}
                      style={{ cursor: "pointer" }}
                    >
                      <td style={{ maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        <strong>{entity.title}</strong>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
                          {isMine ? (
                            <span className="badge badge-info">👤 You</span>
                          ) : (
                            <span className="badge mono" title={entity.owner}>
                              👥 {shortAddress(entity.owner)}
                            </span>
                          )}
                          {entity.hasAttestation && (
                            <span
                              className="badge badge-ok"
                              title="This was shared by someone checked as a member of this folder."
                            >
                              ✓ Member-checked
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {friendlyKind(entity.mimeType, entity.grp)}
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {entity.media?.size ? formatBytes(entity.media.size) : "—"}
                      </td>
                      <td>
                        {entity.sealedMask > 0 ? (
                          findUnlockedKey(entity.gate, entity.gate?.epoch) ? (
                            <span className="badge badge-ok">🔓 Unlocked</span>
                          ) : (
                            <span className="badge badge-warn">🔒 Locked</span>
                          )
                        ) : (
                          <span className="badge badge-info">🌐 Open</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 3 }}>
                          {compat.map((appId) => (
                            <button
                              key={appId}
                              type="button"
                              className="w98-button w98-button-sm"
                              title={`Open in ${APP_CATALOG[appId].name}`}
                              aria-label={`Open in ${APP_CATALOG[appId].name}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                openWith(appId, {
                                  gateKey: entity.gateKey,
                                  entityKey: entity.key,
                                  ...(appId === "haven-trade" ? { tab: "mint" } : {}),
                                });
                              }}
                            >
                              {APP_CATALOG[appId].glyph}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length > visibleRows.length && (
                  <tr>
                    <td colSpan={6} style={{ padding: 10, textAlign: "center" }}>
                      <span style={{ fontSize: 11, opacity: 0.8, marginRight: 8 }}>
                        Showing {visibleRows.length} of {filtered.length} files
                      </span>
                      <button
                        type="button"
                        className="w98-button w98-button-sm"
                        onClick={() => setVisibleCount((c) => c + ROW_PAGE)}
                      >
                        Show {Math.min(ROW_PAGE, filtered.length - visibleRows.length)} more
                      </button>
                    </td>
                  </tr>
                )}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: 18, textAlign: "center", opacity: 0.85 }}>
                      {loadingUniverse
                        ? "Looking for shared files…"
                        : filterKind === "my-uploads" && !wallet.address
                          ? "Connect your wallet (or peek at an address in Wallet) to see your uploads."
                          : filterKind === "my-uploads"
                            ? "You haven't shared anything yet."
                            : "Nothing here yet — shared files will appear as people add them."}
                      {!loadingUniverse &&
                        (filterKind === "all" || filterKind === "my-uploads") && (
                          <div style={{ marginTop: 8 }}>
                            <button
                              type="button"
                              className="w98-button w98-button-primary"
                              onClick={() => windowManager.openApp("haven-bay")}
                            >
                              📤 Share the first file
                            </button>
                          </div>
                        )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Inspector */}
          {selectedEntity && (
            <div
              style={{
                borderTop: "2px solid var(--theme-border-dark)",
                background: "var(--theme-surface)",
                padding: 8,
                flex: "none",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <div>
                  <strong>{selectedEntity.title}</strong>{" "}
                  <span style={{ fontSize: 11, opacity: 0.75 }}>
                    shared by {isMineFromEntity(selectedEntity, myAddrLower)}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  {getCompatibleApps(selectedEntity).filter((a) => a !== "explorer").length === 0 && (
                    <span style={{ fontSize: 11, opacity: 0.75 }}>
                      No app here can open this kind of file yet.
                    </span>
                  )}
                  <button
                    type="button"
                    className="w98-button w98-button-sm"
                    onClick={async () => {
                      const compatible = getCompatibleApps(selectedEntity).filter((a) => a !== "explorer");
                      const targetAppId = compatible[0] ?? "explorer";
                      const url = new URL(window.location.href);
                      url.search = "";
                      url.searchParams.set("app", targetAppId);
                      url.searchParams.set("entityKey", selectedEntity.key);
                      if (selectedEntity.gateKey) url.searchParams.set("gateKey", selectedEntity.gateKey);
                      if (targetAppId === "haven-trade") url.searchParams.set("tab", "mint");
                      if (await copyTextToClipboard(url.toString())) {
                        setActionMsg(
                          `Link copied — it opens this file in ${APP_CATALOG[targetAppId].name}.`,
                        );
                      } else {
                        // No native prompt: it's blocked in sandboxed embeds.
                        // The URL is selectable text in the message line below.
                        setActionMsg(`Couldn't copy automatically — select and copy this link: ${url.toString()}`);
                      }
                    }}
                  >
                    🔗 Copy link
                  </button>
                  {selectedEntity.sealedMask > 0 &&
                    selectedEntity.gate &&
                    !findUnlockedKey(selectedEntity.gate, selectedEntity.gate.epoch) && (
                      <button
                        type="button"
                        className="w98-button w98-button-sm w98-button-primary"
                        disabled={isUnlockingActive}
                        onClick={() => void handleUnlock()}
                        title="One wallet signature unlocks this folder everywhere on this desktop"
                      >
                        {isUnlockingActive ? "Unlocking…" : "🔑 Unlock this folder once"}
                      </button>
                    )}
                  {getCompatibleApps(selectedEntity)
                    .filter((a) => a !== "explorer")
                    .map((appId) => (
                      <button
                        key={appId}
                        type="button"
                        className="w98-button w98-button-sm w98-button-primary"
                        onClick={() =>
                          openWith(appId, {
                            gateKey: selectedEntity.gateKey,
                            entityKey: selectedEntity.key,
                            ...(appId === "haven-trade" ? { tab: "mint" } : {}),
                          })
                        }
                      >
                        {APP_CATALOG[appId].glyph} Open in {APP_CATALOG[appId].name}
                      </button>
                    ))}
                </div>
              </div>

              <details style={{ marginTop: 6 }}>
                <summary style={{ cursor: "pointer", fontSize: 11, opacity: 0.8 }}>File details</summary>
                <div className="mono" style={{ fontSize: 11, marginTop: 4, display: "flex", gap: 10, flexWrap: "wrap", opacity: 0.85 }}>
                  <span>kind: {plainKind(selectedEntity.grp)}</span>
                  <span>format: {selectedEntity.mimeType}</span>
                  <span>id: {shortKey(selectedEntity.key)}</span>
                  {selectedEntity.media?.piece && <span>stored file: {selectedEntity.media.piece.slice(0, 22)}…</span>}
                  {selectedEntity.media?.fcid && <span>stored file: {selectedEntity.media.fcid.slice(0, 22)}…</span>}
                  {selectedEntity.hasAttestation && (
                    <span>
                      member-checked ✓
                      {selectedEntity.attestation?.balance ? ` (balance ${selectedEntity.attestation.balance})` : ""}
                    </span>
                  )}
                </div>
              </details>
              {actionMsg && (
                <div role="status" aria-live="polite" style={{ fontSize: 11, marginTop: 4, color: "var(--theme-info)" }}>
                  {actionMsg}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="app-statusbar">
        <span>
          {filtered.length} file{filtered.length === 1 ? "" : "s"} · {myDaos.length} folder{myDaos.length === 1 ? "" : "s"} you can open · {lockedDaos.length} locked ·{" "}
          {scanStatus} · Enter opens the selected file · / to search
        </span>
        <div style={{ display: "flex", gap: 5 }}>
          <button
            type="button"
            className="w98-button w98-button-sm"
            onClick={() => windowManager.openApp("wallet")}
          >
            🔑 Wallet
          </button>
          <button
            type="button"
            className="w98-button w98-button-sm"
            onClick={() => windowManager.openApp("settings")}
          >
            ⚙️ Settings
          </button>
        </div>
      </div>
    </div>
  );
}
