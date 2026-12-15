import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { AppDefinition, AppId } from "../../config/apps";
import { hasEnteredBefore, markEntered, useDesktop } from "../../context/DesktopContext";
import { useHavenKernel } from "../../context/HavenKernelContext";
import { promptPwaInstall, usePwaInstallAvailable } from "../../lib/pwaInstall";
import { OPEN_WINDOWS_STORAGE_KEY } from "../../hooks/useWindowManager";
import { DesktopIcons } from "./DesktopIcons";
import { TransferDialog } from "./TransferDialog";
// Lazy: the Clippy engine (XMTP/GUN glue) shouldn't ride the entry preload
// graph. On desktop widths it arrives a beat after first paint; on mobile
// (hidden by default) it isn't downloaded until summoned from the tray.
// Loaded via guarded dynamic import (not React.lazy): a failed chunk must
// degrade to a small retry pill, never crash the whole desktop.
type ClippyComponent = ComponentType<{ visible: boolean; onHide: () => void }>;
import { StartMenu } from "./startmenu/StartMenu";
import { Taskbar } from "./taskbar/Taskbar";
import { WindowLayer } from "./windowmanager/WindowLayer";

export function Workspace() {
  const { apps, windowManager, setPhase, isInstalled, uninstallApp, viewport } = useDesktop();
  const { config, arkivProbe, entities, gates, unlockedKeys, refreshUniverse, loadingUniverse, scanError } =
    useHavenKernel();
  const canInstallPwa = usePwaInstallAvailable();
  const [startMenuOpen, setStartMenuOpen] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  // Two desktop tabs share one persisted session: the other tab's writes
  // landing here via `storage` events mean window changes can be overwritten
  // by that tab. Say so once instead of silently reverting windows.
  const [crossTabNotice, setCrossTabNotice] = useState(false);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === OPEN_WINDOWS_STORAGE_KEY && e.newValue) setCrossTabNotice(true);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const winDRef = useRef<{ ids: string[] } | null>(null);
  // On narrow screens windows go fullscreen, so a bottom-right Clippy
  // overlays the app itself (e.g. the dance game's right touch zones).
  // Start hidden there; the taskbar tray button (or the Settings toggle,
  // via the effect below) brings it back.
  const [clippyVisible, setClippyVisible] = useState(
    () => config.clippyEnabled && viewport.width >= 640,
  );
  // Saving the Chat Helper setting should take effect now, not next reload.
  // Manual taskbar toggles don't touch config, so they are not overridden.
  // Compare against the previous value: this effect also runs on mount, and
  // applying the config there would override the narrow-screen hidden start
  // above (Clippy would cover fullscreen app touch zones on phones).
  const [ClippyComp, setClippyComp] = useState<ClippyComponent | null>(null);
  const [clippyLoadFailed, setClippyLoadFailed] = useState(false);
  const loadClippy = useCallback(() => {
    setClippyLoadFailed(false);
    void import("./clippy/ClippyAssistant")
      .then((m) => setClippyComp(() => m.ClippyAssistant))
      .catch(() => setClippyLoadFailed(true));
  }, []);
  useEffect(() => {
    if (clippyVisible && !ClippyComp && !clippyLoadFailed) loadClippy();
  }, [clippyVisible, ClippyComp, clippyLoadFailed, loadClippy]);

  const prevClippyEnabledRef = useRef(config.clippyEnabled);
  useEffect(() => {
    if (prevClippyEnabledRef.current === config.clippyEnabled) return;
    prevClippyEnabledRef.current = config.clippyEnabled;
    setClippyVisible(config.clippyEnabled);
  }, [config.clippyEnabled]);
  // Browser-tab title follows the active window (tab-searchable, screen
  // readers announce it on window switches); restored on unmount.
  const originalTitleRef = useRef(document.title);
  useEffect(() => {
    const active = windowManager.windows.find((w) => w.id === windowManager.activeWindowId);
    document.title = active ? `${active.title} — Desktop 98` : originalTitleRef.current;
    return () => {
      document.title = originalTitleRef.current;
    };
  }, [windowManager.activeWindowId, windowManager.windows]);

  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(
    null,
  );
  const workspaceRef = useRef<HTMLDivElement>(null);
  const didAutoOpen = useRef(false);

  // First visit only: open the friendly welcome. Returning visitors land on a clean desktop.
  useEffect(() => {
    if (!didAutoOpen.current) {
      didAutoOpen.current = true;
      const firstTime = !hasEnteredBefore();
      markEntered();
      if (firstTime) windowManager.openApp("planet", { centered: true });
    }
  }, [windowManager]);

  // Shrinking the browser can strand windows off-screen (title bar
  // unreachable). Clamp every non-maximized window back into view.
  useEffect(() => {
    const { width: vw, height: vh } = viewport;
    for (const w of windowManager.windows) {
      if (w.maximized) continue;
      const width = Math.min(w.width, Math.max(280, vw - 16));
      const height = Math.min(w.height, Math.max(220, vh - 64));
      const x = Math.max(8, Math.min(w.x, Math.max(8, vw - width - 8)));
      const y = Math.max(0, Math.min(w.y, Math.max(0, vh - height - 48)));
      if (width !== w.width || height !== w.height) {
        windowManager.resizeWindow(w.id, { x, y, width, height });
      } else if (x !== w.x || y !== w.y) {
        windowManager.moveWindow(w.id, x, y);
      }
    }
    // viewport metrics only; windowManager identity changes per state update
    // and would re-run this on every window operation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport.width, viewport.height]);

  const rowsPerColumn = Math.max(4, Math.floor((viewport.height - 64) / 86));

  const desktopApps = useMemo(
    () => apps.filter((app) => isInstalled(app.id) && app.category !== "System"),
    [apps, isInstalled],
  );

  const closeStartMenu = useCallback(() => setStartMenuOpen(false), []);

  useEffect(() => {
    let metaAlone = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeStartMenu();
        setCtxMenu(null);
      }
      if (e.key === "Meta") {
        metaAlone = true;
      } else if (metaAlone && e.key.length === 1) {
        metaAlone = false;
      }
      if (e.metaKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        metaAlone = false;
        windowManager.minimizeAll();
      }
      if (e.metaKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        metaAlone = false;
        const saved = winDRef.current?.ids.filter((id) =>
          windowManager.windows.some((w) => w.id === id),
        );
        const savedAllVisible =
          saved !== undefined &&
          saved.length > 0 &&
          saved.every((id) => !windowManager.windows.find((w) => w.id === id)?.minimized);
        if (saved && saved.length > 0 && !savedAllVisible) {
          winDRef.current = null;
          saved.forEach((id) => windowManager.restoreWindow(id));
        } else {
          const visible = windowManager.windows.filter((w) => !w.minimized);
          winDRef.current = visible.length > 0 ? { ids: visible.map((w) => w.id) } : null;
          if (visible.length > 0) windowManager.minimizeAll();
        }
      }
      if (e.altKey && e.key.toLowerCase() === "f4") {
        e.preventDefault();
        const id = windowManager.activeWindowId;
        if (id) windowManager.closeWindow(id);
      }
      // '?' reopens About (where the keyboard guide lives) — never while
      // typing in a host input/textarea (iframe apps keep their own keys).
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (
          t instanceof HTMLInputElement ||
          t instanceof HTMLTextAreaElement ||
          t instanceof HTMLSelectElement ||
          (t !== null && t.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        windowManager.openApp("about");
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Meta") {
        if (metaAlone) setStartMenuOpen((v) => !v);
        metaAlone = false;
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [closeStartMenu, windowManager]);

  const onDesktopPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      e.target === workspaceRef.current ||
      (e.target as HTMLElement).dataset.desktop === "true"
    ) {
      setSelection(new Set());
      closeStartMenu();
      setCtxMenu(null);
      const rect = workspaceRef.current?.getBoundingClientRect();
      if (rect) {
        setMarquee({
          x1: e.clientX - rect.left,
          y1: e.clientY - rect.top,
          x2: e.clientX - rect.left,
          y2: e.clientY - rect.top,
        });
      }
    }
  };

  const onDesktopContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      e.target === workspaceRef.current ||
      (e.target as HTMLElement).dataset.desktop === "true"
    ) {
      e.preventDefault();
      closeStartMenu();
      setSelection(new Set());
      const rect = workspaceRef.current?.getBoundingClientRect();
      if (rect) {
        setCtxMenu({
          x: Math.min(e.clientX - rect.left, Math.max(0, rect.width - 190)),
          y: Math.min(e.clientY - rect.top, Math.max(0, rect.height - 175)),
        });
      }
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      setCtxMenu(null);
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      setCtxMenu(null);
      workspaceRef.current?.focus({ preventScroll: true });
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "ArrowDown"
        ? items[(idx + 1) % items.length]
        : items[(idx - 1 + items.length) % items.length];
    next?.focus();
  };

  // Releasing the pointer outside the workspace never reaches
  // onDesktopPointerUp — clear any in-progress marquee at the window level
  // (bubbling order runs the workspace handler, with hit-testing, first).
  useEffect(() => {
    const clear = () => setMarquee(null);
    window.addEventListener("pointerup", clear);
    window.addEventListener("pointercancel", clear);
    return () => {
      window.removeEventListener("pointerup", clear);
      window.removeEventListener("pointercancel", clear);
    };
  }, []);

  const onDesktopPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!marquee) return;
    const rect = workspaceRef.current?.getBoundingClientRect();
    if (rect) {
      setMarquee((m) =>
        m ? { ...m, x2: e.clientX - rect.left, y2: e.clientY - rect.top } : m,
      );
    }
  };

  const onDesktopPointerUp = () => {
    if (!marquee) return;
    const box = {
      left: Math.min(marquee.x1, marquee.x2),
      right: Math.max(marquee.x1, marquee.x2),
      top: Math.min(marquee.y1, marquee.y2),
      bottom: Math.max(marquee.y1, marquee.y2),
    };
    const hits = new Set<string>();
    const rect = workspaceRef.current?.getBoundingClientRect();
    if (rect) {
      document.querySelectorAll<HTMLElement>("[data-icon-id]").forEach((el) => {
        const r = el.getBoundingClientRect();
        const x = r.left - rect.left;
        const y = r.top - rect.top;
        if (x < box.right && x + r.width > box.left && y < box.bottom && y + r.height > box.top) {
          hits.add(el.dataset.iconId as string);
        }
      });
    }
    setSelection(hits);
    setMarquee(null);
  };

  const toggleSelected = (id: string, additive: boolean) => {
    setSelection((current) => {
      if (additive) {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }
      return new Set([id]);
    });
  };

  return (
    <div className="workspace-layout">
      <h1 className="sr-only">Desktop 98</h1>
      <div className="workspace-desktop-area">
        <div
          ref={workspaceRef}
          className="workspace-desktop"
          data-desktop="true"
          tabIndex={-1}
          onPointerDown={onDesktopPointerDown}
          onPointerMove={onDesktopPointerMove}
          onPointerUp={onDesktopPointerUp}
          onContextMenu={onDesktopContextMenu}
        >
          <DesktopIcons
            apps={desktopApps}
            columns={rowsPerColumn}
            selection={selection}
            onToggleSelect={toggleSelected}
            onOpen={(app: AppDefinition) => {
              closeStartMenu();
              windowManager.openApp(app.id);
            }}
            onRemove={(app: AppDefinition) => uninstallApp(app.id)}
          />

          {desktopApps.length === 0 && (
            <div
              style={{
                position: "absolute",
                left: "50%",
                top: "45%",
                transform: "translate(-50%, -50%)",
                textAlign: "center",
                zIndex: 1,
              }}
            >
              <p style={{ margin: "0 0 10px" }}>No apps on your desktop right now.</p>
              <button
                type="button"
                className="w98-button w98-button-primary"
                onClick={() => windowManager.openApp("microstore")}
              >
                🛒 Open the App Store
              </button>
              <p style={{ margin: "10px 0 0", fontSize: 11, opacity: 0.75 }}>
                Everything in the store puts itself right back here.
              </p>
            </div>
          )}

          <div className="desktop-watermark mono" aria-hidden="true">
            <strong>DESKTOP 98</strong>
            <div>
              {arkivProbe?.online ? "● Files online" : "○ Connecting to the files…"}
            </div>
            <div>
              {entities.length} files · {gates.length} locked folders · {unlockedKeys.length}{" "}
              unlocked by you
            </div>
          </div>

          {marquee && (
            <div
              className="marquee-rectangle"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
            />
          )}

          {ctxMenu && (
            <div
              className="w98-menu"
              role="menu"
              aria-label="Desktop menu"
              onKeyDown={onMenuKeyDown}
              style={{
                position: "absolute",
                left: ctxMenu.x,
                top: ctxMenu.y,
                zIndex: 60,
                minWidth: 180,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                autoFocus
                disabled={loadingUniverse}
                onClick={() => {
                  setCtxMenu(null);
                  void refreshUniverse();
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  🔄
                </span>
                <span>{loadingUniverse ? "Refreshing…" : "Refresh files"}</span>
              </button>
              {canInstallPwa && (
                <button
                  type="button"
                  role="menuitem"
                  className="w98-menu-item"
                  onClick={() => {
                    setCtxMenu(null);
                    void promptPwaInstall();
                  }}
                >
                  <span className="menu-glyph" aria-hidden="true">
                    📲
                  </span>
                  <span>Install Desktop 98…</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                onClick={() => {
                  setCtxMenu(null);
                  windowManager.openApp("planet", { centered: true });
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  👋
                </span>
                <span>How It Works</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                onClick={() => {
                  setCtxMenu(null);
                  windowManager.openApp("settings");
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  ⚙️
                </span>
                <span>Settings</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                onClick={() => {
                  setCtxMenu(null);
                  windowManager.openApp("microstore");
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  🛒
                </span>
                <span>App Store</span>
              </button>
              <div className="w98-menu-separator" />
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                onClick={() => {
                  setCtxMenu(null);
                  windowManager.openApp("shutdown", { centered: true });
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  🔌
                </span>
                <span>Shut Down…</span>
              </button>
            </div>
          )}

          <WindowLayer />
          <TransferDialog />
        </div>
      </div>

      {ClippyComp ? (
        <ClippyComp
          visible={clippyVisible}
          onHide={() => setClippyVisible(false)}
        />
      ) : clippyLoadFailed && clippyVisible ? (
        <div className="clippy-load-failed" role="status">
          <span>📎 Clippy couldn&apos;t load.</span>
          <button type="button" className="w98-button w98-button-sm" onClick={loadClippy}>
            Retry
          </button>
          <button
            type="button"
            className="w98-button w98-button-sm"
            onClick={() => window.location.reload()}
          >
            Reload desktop
          </button>
        </div>
      ) : null}

      {crossTabNotice && (
        <div className="offline-banner" role="status">
          <span>
            ⚠ This desktop is also open in another tab — window changes here may be
            overwritten by that tab.
          </span>
          <button
            type="button"
            className="w98-button w98-button-sm"
            onClick={() => setCrossTabNotice(false)}
          >
            Dismiss
          </button>
        </div>
      )}

      {!browserOnline && (
        <div className="offline-banner" role="status">
          📴 You&apos;re offline — shared files may not load. Anything already open keeps
          working where it can; the shelf refreshes itself when you reconnect.
        </div>
      )}

      {browserOnline && scanError && (
        <div className="offline-banner" role="alert">
          <span>⚠ {scanError}</span>
          <button
            type="button"
            className="w98-button w98-button-sm"
            disabled={loadingUniverse}
            onClick={() => void refreshUniverse()}
          >
            {loadingUniverse ? "Retrying…" : "Retry now"}
          </button>
        </div>
      )}

      <Taskbar
        startMenuOpen={startMenuOpen}
        onToggleStartMenu={() => setStartMenuOpen((v) => !v)}
        onOpenApp={(id: AppId) => {
          closeStartMenu();
          windowManager.openApp(id);
        }}
        clippyVisible={clippyVisible}
        onToggleClippy={() => setClippyVisible((v) => !v)}
        onShutdown={() => setPhase("shutdown")}
      />

      {startMenuOpen && <StartMenu onClose={closeStartMenu} />}
    </div>
  );
}
