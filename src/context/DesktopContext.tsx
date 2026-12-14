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
import { APP_CATALOG, type AppDefinition, type AppId } from "../config/apps";
import {
  sanitizeRoutePath,
  useWindowManager,
  type WindowLaunchParams,
  type WindowManager,
} from "../hooks/useWindowManager";
import { isAllowedBridgeOrigin, isSameOriginBridgeOrigin } from "../kernel/osBridgeHost";
import { useHavenKernel } from "./HavenKernelContext";

export type BootPhase = "boot-menu" | "splash" | "login" | "workspace" | "shutdown" | "bsod";

interface DesktopContextValue {
  phase: BootPhase;
  setPhase: (phase: BootPhase) => void;
  apps: AppDefinition[];
  installedIds: Set<string>;
  isInstalled: (appId: string) => boolean;
  installApp: (appId: AppId) => void;
  uninstallApp: (appId: AppId) => void;
  windowManager: WindowManager;
  openWith: (appId: AppId, params: WindowLaunchParams) => void;
  viewport: { width: number; height: number };
  isMobile: boolean;
}

const INSTALLED_STORAGE_KEY = "haven-os:installed-apps:v1";
const ENTERED_STORAGE_KEY = "desktop98:entered:v1";

/** True once this browser has reached the workspace before — returning visitors skip the boot screens. */
export function hasEnteredBefore(): boolean {
  try {
    return localStorage.getItem(ENTERED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markEntered(): void {
  try {
    localStorage.setItem(ENTERED_STORAGE_KEY, "1");
  } catch {
    // ignore
  }
}
const DesktopContext = createContext<DesktopContextValue | null>(null);

function useViewport() {
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return viewport;
}

export function DesktopProvider({ children }: { children: ReactNode }) {
  const { config, wallet, entities } = useHavenKernel();
  const [phase, setPhase] = useState<BootPhase>(() => {
    // Narrow screens skip the retro boot menu on first run too: phones get
    // the welcome window straight away (wallet lives in the taskbar tray).
    const narrowFirstRun =
      typeof window !== "undefined" && window.innerWidth < 640;
    return config.skipBootScreen || hasEnteredBefore() || narrowFirstRun
      ? "workspace"
      : "boot-menu";
  });

  const [installedIds, setInstalledIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(INSTALLED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) return new Set(parsed);
      }
    } catch {
      // ignore
    }
    return new Set(
      Object.values(APP_CATALOG)
        .filter((a) => a.installed)
        .map((a) => a.id),
    );
  });

  const viewport = useViewport();
  const windowManager = useWindowManager(viewport, installedIds);

  const persistInstalled = (next: Set<string>) => {
    try {
      localStorage.setItem(INSTALLED_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // ignore
    }
  };

  const installApp = useCallback((appId: AppId) => {
    setInstalledIds((curr) => {
      const next = new Set(curr);
      next.add(appId);
      persistInstalled(next);
      return next;
    });
  }, []);

  const uninstallApp = useCallback(
    (appId: AppId) => {
      // Uninstalling closes the app's open windows (icons alone would
      // leave a running window for an app that no longer exists here).
      windowManager.windows.filter((w) => w.appId === appId).forEach((w) => windowManager.closeWindow(w.id));
      setInstalledIds((curr) => {
        const next = new Set(curr);
        next.delete(appId);
        persistInstalled(next);
        return next;
      });
    },
    [windowManager],
  );

  const isInstalled = useCallback((appId: string) => installedIds.has(appId), [installedIds]);

  const openWith = useCallback(
    (appId: AppId, params: WindowLaunchParams) => {
      windowManager.openApp(appId, { force: true, launchParams: params });
    },
    [windowManager],
  );

  // Shareable deep links: ?app=haven-trade&tab=trade&token=0x… opens that window
  // directly (skipping boot theater). System apps (shutdown/wallet/settings) can
  // never be deep-linked — a URL must not drive power or credential surfaces.
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const appId = params.get("app");
    if (!appId || !(appId in APP_CATALOG)) return;
    const def = APP_CATALOG[appId as AppId];
    if (def.category === "System" || appId === "wallet" || appId === "settings" || appId === "shutdown") return;
    deepLinkHandledRef.current = true;
    const launchParams: WindowLaunchParams = {};
    for (const k of ["tab", "gateKey", "entityKey", "token"] as const) {
      const v = params.get(k);
      if (v) launchParams[k] = v;
    }
    if (!installedIds.has(appId)) installApp(appId as AppId);
    // A deep link is an intentional arrival — don't also dump the welcome window on top.
    markEntered();
    setPhase("workspace");
    openWith(appId as AppId, launchParams);
    // Consume the link: drop the query so reloads behave like normal visits
    // (session restore applies; a deliberately closed app stays closed)
    // instead of re-arriving as a fresh deep link on every reload.
    try {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    } catch {
      // History unavailable (sandboxed embeds): the link simply stays.
    }
    // Mount-only by design (ref-guarded); installedIds/installApp/openWith are stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen to same-origin / iframe OS bridge messages
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!isAllowedBridgeOrigin(ev.origin)) return;
      const data = ev.data as
        | { type?: string; appId?: AppId; params?: WindowLaunchParams; path?: string }
        | null;
      if (!data || typeof data !== "object") return;
      if (data.type === "HAVEN_OS_GET_CONTEXT" && ev.source && "postMessage" in ev.source) {
        (ev.source as Window).postMessage(
          {
            type: "HAVEN_OS_CONTEXT",
            payload: {
              arkivRpcUrl: config.arkivRpcUrl,
              havenAolCanisterId: config.havenAolCanisterId,
              walletAddress: wallet.address,
              entityCount: entities.length,
            },
          },
          ev.origin,
        );
      } else if (data.type === "HAVEN_OS_OPEN_APP" && data.appId && data.appId in APP_CATALOG) {
        const targetApp = APP_CATALOG[data.appId];
        const isSystemApp =
          targetApp.category === "System" ||
          data.appId === "wallet" ||
          data.appId === "settings" ||
          data.appId === "shutdown";
        if (isSystemApp && !isSameOriginBridgeOrigin(ev.origin)) return;
        openWith(data.appId, data.params ?? {});
      } else if (data.type === "HAVEN_OS_ROUTE" && typeof data.path === "string") {
        // A routed iframe app (the boards) reports its current in-app path so
        // session restore can reopen it at the same page. The sender is
        // pinned by its allowlisted origin → app; the path is validated to a
        // plain relative route before it can influence any iframe URL, and
        // the update is quiet (no focus/z-order churn while navigating).
        const path = sanitizeRoutePath(data.path);
        if (!path) return;
        let appId: AppId | undefined;
        for (const [id, mount] of Object.entries(config.appMounts)) {
          try {
            if (new URL(mount.url, window.location.href).origin === ev.origin) {
              appId = id as AppId;
              break;
            }
          } catch {
            // unparsable mount URL: keep looking
          }
        }
        if (!appId) {
          for (const def of Object.values(APP_CATALOG)) {
            if (def.render.kind !== "iframe") continue;
            try {
              if (new URL(def.render.url).origin === ev.origin) {
                appId = def.id;
                break;
              }
            } catch {
              // ignore
            }
          }
        }
        if (!appId) return;
        for (const w of windowManager.windows.filter((win) => win.appId === appId)) {
          if (w.launchParams?.path !== path) {
            windowManager.updateLaunchParamsQuiet(w.id, { ...w.launchParams, path });
          }
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [config.arkivRpcUrl, config.havenAolCanisterId, config.appMounts, wallet.address, entities.length, openWith]);

  const apps = useMemo(
    () =>
      Object.values(APP_CATALOG).filter(
        (app) => app.category !== "System" || installedIds.has(app.id),
      ),
    [installedIds],
  );

  const value = useMemo<DesktopContextValue>(
    () => ({
      phase,
      setPhase,
      apps,
      installedIds,
      isInstalled,
      installApp,
      uninstallApp,
      windowManager,
      openWith,
      viewport,
      isMobile: viewport.width < 640,
    }),
    [
      phase,
      apps,
      installedIds,
      isInstalled,
      installApp,
      uninstallApp,
      windowManager,
      openWith,
      viewport,
    ],
  );

  return <DesktopContext.Provider value={value}>{children}</DesktopContext.Provider>;
}

export function useDesktop(): DesktopContextValue {
  const ctx = useContext(DesktopContext);
  if (!ctx) throw new Error("useDesktop must be used within DesktopProvider");
  return ctx;
}
