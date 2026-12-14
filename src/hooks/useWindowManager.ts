import { useCallback, useEffect, useMemo, useReducer } from "react";
import { APP_CATALOG, type AppDefinition, type AppId } from "../config/apps.ts";

export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowLaunchParams {
  gateKey?: string;
  entityKey?: string;
  tab?: string;
  /** e.g. a token address for HavenTrade deep links (?app=haven-trade&tab=trade&token=0x…) */
  token?: string;
  /** In-app route for routed iframe apps (boards), reported by the framed
   * app so a restored session reopens at the same page. Relative only. */
  path?: string;
}

/** Validate an in-app route reported by a framed app / restored from storage.
 * Relative paths only — no schemes, no protocol-relative hosts, no traversal. */
export function sanitizeRoutePath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const p = raw.trim();
  if (!p || p.length > 300) return undefined;
  if (!p.startsWith("/") || p.startsWith("//")) return undefined;
  if (p.includes("\\") || p.includes("..") || /[\u0000-\u001f\u007f]/.test(p)) return undefined;
  return p;
}

export interface WindowInstance extends WindowGeometry {
  id: string;
  appId: AppId;
  title: string;
  minimized: boolean;
  maximized: boolean;
  zIndex: number;
  restore?: WindowGeometry;
  installTarget?: AppId;
  launchParams?: WindowLaunchParams;
}

interface WindowManagerState {
  windows: WindowInstance[];
  activeWindowId: string | null;
  zCounter: number;
}

type WindowManagerAction =
  | {
      type: "open";
      appId: AppId;
      id: string;
      geometry: WindowGeometry;
      installTarget?: AppId;
      launchParams?: WindowLaunchParams;
      titleOverride?: string;
    }
  | { type: "close"; id: string }
  | { type: "focus"; id: string }
  | { type: "minimize"; id: string }
  | { type: "minimizeAll" }
  | { type: "restore"; id: string }
  | { type: "toggleMaximize"; id: string; viewport: { width: number; height: number } }
  | { type: "move"; id: string; x: number; y: number }
  | { type: "resize"; id: string; geometry: WindowGeometry }
  | { type: "setTitle"; id: string; title: string }
  | { type: "updateParams"; id: string; launchParams: WindowLaunchParams }
  | { type: "updateParamsQuiet"; id: string; launchParams: WindowLaunchParams };

function isMinimized(state: WindowManagerState, id: string): boolean {
  return state.windows.some((w) => w.id === id && w.minimized);
}

function topmostVisible(windows: WindowInstance[]): string | null {
  const visible = windows.filter((w) => !w.minimized).sort((a, b) => b.zIndex - a.zIndex);
  return visible[0]?.id ?? null;
}

function reducer(state: WindowManagerState, action: WindowManagerAction): WindowManagerState {
  switch (action.type) {
    case "open": {
      const app = APP_CATALOG[action.appId];
      const zIndex = state.zCounter + 1;
      const win: WindowInstance = {
        id: action.id,
        appId: action.appId,
        title: action.titleOverride ?? app.windowTitle ?? app.name,
        ...action.geometry,
        minimized: false,
        maximized: false,
        zIndex,
        installTarget: action.installTarget,
        launchParams: action.launchParams,
      };
      return {
        ...state,
        windows: [...state.windows, win],
        activeWindowId: action.id,
        zCounter: zIndex,
      };
    }
    case "close": {
      const windows = state.windows.filter((w) => w.id !== action.id);
      const active =
        state.activeWindowId === action.id ? topmostVisible(windows) : state.activeWindowId;
      return { ...state, windows, activeWindowId: active };
    }
    case "focus": {
      if (state.activeWindowId === action.id && !isMinimized(state, action.id)) return state;
      const zIndex = state.zCounter + 1;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, zIndex, minimized: false } : w,
        ),
        activeWindowId: action.id,
        zCounter: zIndex,
      };
    }
    case "minimize": {
      const windows = state.windows.map((w) =>
        w.id === action.id ? { ...w, minimized: true } : w,
      );
      const active =
        state.activeWindowId === action.id ? topmostVisible(windows) : state.activeWindowId;
      return { ...state, windows, activeWindowId: active };
    }
    case "minimizeAll": {
      return {
        ...state,
        windows: state.windows.map((w) => ({ ...w, minimized: true })),
        activeWindowId: null,
      };
    }
    case "restore": {
      const zIndex = state.zCounter + 1;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, minimized: false, zIndex } : w,
        ),
        activeWindowId: action.id,
        zCounter: zIndex,
      };
    }
    case "toggleMaximize": {
      const zIndex = state.zCounter + 1;
      const windows = state.windows.map((w) => {
        if (w.id !== action.id) return w;
        if (w.maximized) {
          const r = w.restore ?? { x: 80, y: 50, width: 760, height: 500 };
          return { ...w, ...r, maximized: false, restore: undefined, zIndex };
        }
        return {
          ...w,
          restore: { x: w.x, y: w.y, width: w.width, height: w.height },
          x: 0,
          y: 0,
          width: action.viewport.width,
          height: action.viewport.height,
          maximized: true,
          zIndex,
        };
      });
      return { ...state, windows, activeWindowId: action.id, zCounter: zIndex };
    }
    case "move":
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, x: action.x, y: action.y } : w,
        ),
      };
    case "resize":
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, ...action.geometry } : w,
        ),
      };
    case "setTitle":
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, title: action.title } : w,
        ),
      };
    case "updateParams": {
      const zIndex = state.zCounter + 1;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id
            ? { ...w, launchParams: action.launchParams, minimized: false, zIndex }
            : w,
        ),
        activeWindowId: action.id,
        zCounter: zIndex,
      };
    }
    case "updateParamsQuiet": {
      // Session bookkeeping only (e.g. an iframe reporting its current route
      // for restore): never raise, focus, or un-minimize the window — the
      // user may be reading a different window while this one navigates.
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.id ? { ...w, launchParams: action.launchParams } : w,
        ),
      };
    }
  }
}

// --- Session restore --------------------------------------------------------
// A desktop that forgets every open window on reload makes returning users
// rebuild their workspace from scratch each visit. Persist the open windows
// (app, geometry, launch params) on this device and restore them on the next
// load. Dialogs (install/shutdown) and link apps are never persisted — they
// are transient, not workspace. Capped so a restored session can't bury a
// returning user (or their bandwidth) under a dozen cold iframes.
export const OPEN_WINDOWS_STORAGE_KEY = "haven-os:open-windows:v1";
const RESTORE_MAX_WINDOWS_DESKTOP = 6;
const RESTORE_MAX_WINDOWS_MOBILE = 3;
const NON_RESTORABLE_APPS: ReadonlySet<string> = new Set(["install", "shutdown"]);

interface PersistedWindow {
  id: string;
  appId: string;
  title?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  minimized?: unknown;
  maximized?: unknown;
  restore?: Partial<WindowGeometry> | undefined;
  launchParams?: WindowLaunchParams | undefined;
  zIndex?: unknown;
}

function finiteNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function sanitizeLaunchParams(raw: unknown): WindowLaunchParams | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const src = raw as Record<string, unknown>;
  const out: WindowLaunchParams = {};
  for (const k of ["gateKey", "entityKey", "tab", "token"] as const) {
    const v = src[k];
    if (typeof v === "string" && v) out[k] = v;
  }
  const path = sanitizeRoutePath(src.path);
  if (path) out.path = path;
  return Object.keys(out).length > 0 ? out : undefined;
}

function restorableWindow(
  w: PersistedWindow,
  installedIds: Set<string> | undefined,
  seenIds: Set<string>,
): WindowInstance | null {
  if (typeof w?.id !== "string" || !w.id || seenIds.has(w.id)) return null;
  if (typeof w.appId !== "string" || !(w.appId in APP_CATALOG)) return null;
  if (NON_RESTORABLE_APPS.has(w.appId)) return null;
  const app = APP_CATALOG[w.appId as AppId];
  if (app.render.kind === "link") return null;
  if (installedIds && installedIds.size > 0 && !installedIds.has(w.appId)) return null;
  seenIds.add(w.id);
  const restoreRaw = w.restore && typeof w.restore === "object" ? w.restore : undefined;
  return {
    id: w.id,
    appId: w.appId as AppId,
    title: typeof w.title === "string" && w.title ? w.title : app.windowTitle ?? app.name,
    x: finiteNumber(w.x, 96),
    y: finiteNumber(w.y, 40),
    width: Math.max(280, finiteNumber(w.width, app.width)),
    height: Math.max(220, finiteNumber(w.height, app.height)),
    minimized: w.minimized === true,
    maximized: w.maximized === true,
    restore: restoreRaw
      ? {
          x: finiteNumber(restoreRaw.x, 80),
          y: finiteNumber(restoreRaw.y, 50),
          width: Math.max(280, finiteNumber(restoreRaw.width, 760)),
          height: Math.max(220, finiteNumber(restoreRaw.height, 500)),
        }
      : undefined,
    launchParams: sanitizeLaunchParams(w.launchParams),
    zIndex: finiteNumber(w.zIndex, 10),
  };
}

/** True when this load arrived via a shareable deep link (?app=…): an
 * intentional arrival at one specific app/file should not also resurrect
 * the previous session's whole workspace underneath it. Mirrors the
 * deep-link eligibility rules in DesktopContext (no system apps). */
function hasDeepLinkArrival(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const appId = new URLSearchParams(window.location.search).get("app");
    if (!appId || !(appId in APP_CATALOG)) return false;
    const def = APP_CATALOG[appId as AppId];
    return def.category !== "System" && appId !== "wallet" && appId !== "settings" && appId !== "shutdown";
  } catch {
    return false;
  }
}

export function loadPersistedWindows(
  installedIds: Set<string> | undefined,
  viewportWidth: number,
): WindowManagerState {
  const empty: WindowManagerState = { windows: [], activeWindowId: null, zCounter: 10 };
  if (hasDeepLinkArrival()) return empty;
  try {
    const raw = localStorage.getItem(OPEN_WINDOWS_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as { windows?: PersistedWindow[] };
    if (!Array.isArray(parsed.windows)) return empty;
    const cap = viewportWidth < 640 ? RESTORE_MAX_WINDOWS_MOBILE : RESTORE_MAX_WINDOWS_DESKTOP;
    const seenIds = new Set<string>();
    const windows = parsed.windows
      .map((w) => restorableWindow(w, installedIds, seenIds))
      .filter((w): w is WindowInstance => w !== null)
      .sort((a, b) => b.zIndex - a.zIndex)
      .slice(0, cap)
      .sort((a, b) => a.zIndex - b.zIndex);
    if (windows.length === 0) return empty;
    const active = [...windows].reverse().find((w) => !w.minimized)?.id ?? null;
    return {
      windows,
      activeWindowId: active,
      zCounter: Math.max(10, ...windows.map((w) => w.zIndex)),
    };
  } catch {
    return empty;
  }
}

function persistWindows(windows: WindowInstance[]): void {
  try {
    const kept = windows.filter(
      (w) => !NON_RESTORABLE_APPS.has(w.appId) && APP_CATALOG[w.appId]?.render.kind !== "link",
    );
    localStorage.setItem(
      OPEN_WINDOWS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        windows: kept.map((w) => ({
          id: w.id,
          appId: w.appId,
          title: w.title,
          x: w.x,
          y: w.y,
          width: w.width,
          height: w.height,
          minimized: w.minimized,
          maximized: w.maximized,
          restore: w.restore,
          launchParams: w.launchParams,
          zIndex: w.zIndex,
        })),
      }),
    );
  } catch {
    // Storage full/unavailable: session restore is a nicety, never a blocker.
  }
}

export interface OpenAppOptions {
  centered?: boolean;
  force?: boolean;
  launchParams?: WindowLaunchParams;
  /** If true, always spawn a new window instance (great for side-by-side Fairhaven vs Redhaven!). */
  newInstance?: boolean;
  /** Optional explicit geometry (e.g. for tiling side-by-side demos). */
  geometry?: Partial<WindowGeometry>;
}

export function useWindowManager(
  viewport: { width: number; height: number },
  installedIds?: Set<string>,
) {
  const [state, dispatch] = useReducer(
    reducer,
    undefined as unknown as WindowManagerState,
    () => loadPersistedWindows(installedIds, viewport.width),
  );

  // Debounced session save: drags/resizes fire many state updates, and the
  // workspace must be resumable whichever moment the tab goes away. The
  // pagehide flush covers closing the tab inside the debounce window.
  useEffect(() => {
    const flush = () => persistWindows(state.windows);
    const t = window.setTimeout(flush, 250);
    window.addEventListener("pagehide", flush);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pagehide", flush);
    };
  }, [state.windows]);

  const openApp = useCallback(
    (appId: AppId, options: OpenAppOptions = {}) => {
      const app = APP_CATALOG[appId];
      if (!app) return;

      if (
        !options.force &&
        installedIds &&
        app.category !== "System" &&
        !installedIds.has(appId)
      ) {
        // One install prompt per app: repeated clicks (icon + Start menu)
        // must not stack duplicate dialogs.
        const existingDialog = state.windows.find(
          (w) => w.appId === "install" && w.installTarget === appId,
        );
        if (existingDialog) {
          dispatch({ type: "focus", id: existingDialog.id });
          return;
        }
        const dialogId = `install-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        dispatch({
          type: "open",
          appId: "install",
          id: dialogId,
          installTarget: appId,
          geometry: {
            x: Math.max(0, (viewport.width - 420) / 2),
            y: Math.max(0, (viewport.height - 230) / 2 - 20),
            width: Math.min(420, viewport.width - 16),
            height: Math.min(230, viewport.height - 16),
          },
        });
        return;
      }

      if (app.render.kind === "link") {
        window.open(app.render.url, "_blank", "noopener,noreferrer");
        return;
      }

      // If an instance of this app already exists and caller didn't request a new one,
      // focus it and update launchParams (e.g. clicking "Open in Fairhaven" from Gate Explorer).
      if (!options.newInstance) {
        const existing = state.windows.find((w) => w.appId === appId);
        if (existing) {
          if (options.launchParams) {
            dispatch({ type: "updateParams", id: existing.id, launchParams: options.launchParams });
          } else {
            dispatch({ type: "focus", id: existing.id });
          }
          return;
        }
      }

      const id = `${appId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const count = state.windows.length;
      const w = Math.min(options.geometry?.width ?? app.width, Math.max(280, viewport.width - 24));
      const h = Math.min(options.geometry?.height ?? app.height, Math.max(220, viewport.height - 64));

      const geometry: WindowGeometry = {
        x:
          options.geometry?.x ??
          (options.centered
            ? Math.max(8, (viewport.width - w) / 2)
            : Math.min(Math.max(96, 110 + (count % 6) * 28), Math.max(8, viewport.width - w - 12))),
        y:
          options.geometry?.y ??
          (options.centered
            ? Math.max(8, (viewport.height - h) / 2 - 20)
            : Math.min(20 + (count % 6) * 26, Math.max(8, viewport.height - h - 48))),
        width: w,
        height: h,
      };

      dispatch({
        type: "open",
        appId,
        id,
        geometry,
        launchParams: options.launchParams,
      });
    },
    [state.windows, viewport.width, viewport.height, installedIds],
  );

  const openSideBySide = useCallback(
    (leftAppId: AppId, rightAppId: AppId, launchParams?: WindowLaunchParams) => {
      // Narrow screens: stack vertically at full width instead of overflowing horizontally.
      if (viewport.width < 720) {
        const w = Math.max(280, viewport.width - 16);
        const totalH = Math.max(320, viewport.height - 72);
        const halfH = Math.floor((totalH - 8) / 2);
        openApp(leftAppId, {
          force: true,
          newInstance: true,
          launchParams,
          geometry: { x: 8, y: 8, width: w, height: halfH },
        });
        openApp(rightAppId, {
          force: true,
          newInstance: true,
          launchParams,
          geometry: { x: 8, y: halfH + 16, width: w, height: halfH },
        });
        return;
      }
      const availW = Math.max(600, viewport.width - 24);
      const availH = Math.max(360, viewport.height - 64);
      const halfW = Math.floor((availW - 12) / 2);

      openApp(leftAppId, {
        force: true,
        newInstance: true,
        launchParams,
        geometry: { x: 10, y: 12, width: halfW, height: availH },
      });
      openApp(rightAppId, {
        force: true,
        newInstance: true,
        launchParams,
        geometry: { x: halfW + 18, y: 12, width: halfW, height: availH },
      });
    },
    [openApp, viewport.width, viewport.height],
  );

  return useMemo(
    () => ({
      windows: state.windows,
      activeWindowId: state.activeWindowId,
      openApp,
      openSideBySide,
      closeWindow: (id: string) => dispatch({ type: "close", id }),
      focusWindow: (id: string) => dispatch({ type: "focus", id }),
      minimizeWindow: (id: string) => dispatch({ type: "minimize", id }),
      minimizeAll: () => dispatch({ type: "minimizeAll" }),
      restoreWindow: (id: string) => dispatch({ type: "restore", id }),
      toggleMaximize: (id: string) => dispatch({ type: "toggleMaximize", id, viewport }),
      moveWindow: (id: string, x: number, y: number) => dispatch({ type: "move", id, x, y }),
      resizeWindow: (id: string, geometry: WindowGeometry) =>
        dispatch({ type: "resize", id, geometry }),
      setWindowTitle: (id: string, title: string) => dispatch({ type: "setTitle", id, title }),
      updateLaunchParamsQuiet: (id: string, launchParams: WindowLaunchParams) =>
        dispatch({ type: "updateParamsQuiet", id, launchParams }),
    }),
    [state, openApp, openSideBySide, viewport],
  );
}

export type WindowManager = ReturnType<typeof useWindowManager>;
export type { AppDefinition };
