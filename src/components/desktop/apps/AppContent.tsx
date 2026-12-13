import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { AppDefinition, AppId } from "../../../config/apps";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import type { WindowInstance } from "../../../hooks/useWindowManager";
import { HAVEN_OS_BRIDGE_CHANNEL } from "../../../kernel/osBridgeHost";
import { ErrorBoundary } from "../../ErrorBoundary";

/**
 * Retries a dynamic chunk import once on transient IPFS/PinMe gateway glitches
 * before letting the window-level ErrorBoundary handle it cleanly.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await loader();
    } catch (firstError) {
      await new Promise((r) => window.setTimeout(r, 400));
      try {
        return await loader();
      } catch {
        throw firstError;
      }
    }
  });
}

const ExplorerApp = lazyWithRetry(() => import("./ExplorerApp"));
const PlanetVisualizerApp = lazyWithRetry(() => import("./PlanetVisualizerApp"));
const AtlasApp = lazyWithRetry(() => import("./AtlasApp"));
const MicrostoreApp = lazyWithRetry(() => import("./MicrostoreApp"));
const ControlPanelApp = lazyWithRetry(() => import("./ControlPanelApp"));
const WalletApp = lazyWithRetry(() => import("./WalletApp"));
const AboutApp = lazyWithRetry(() => import("./AboutApp"));
const NotepadApp = lazyWithRetry(() => import("./NotepadApp"));
const ShutdownApp = lazyWithRetry(() => import("./ShutdownApp"));
const InstallApp = lazyWithRetry(() => import("./InstallApp"));
const ShoutboxApp = lazyWithRetry(() => import("./ShoutboxApp"));

const OS_NATIVE_APPS: Partial<Record<AppId, ComponentType<{ window: WindowInstance }>>> = {
  explorer: ExplorerApp,
  planet: PlanetVisualizerApp,
  atlas: AtlasApp,
  microstore: MicrostoreApp,
  settings: ControlPanelApp,
  wallet: WalletApp,
  about: AboutApp,
  notepad: NotepadApp,
  shutdown: ShutdownApp,
  install: InstallApp,
  shoutbox: ShoutboxApp,
};

interface AppContentProps {
  window: WindowInstance;
  app: AppDefinition;
}

function buildIframeUrl(
  baseUrl: string,
  gateKey?: string,
  entityKey?: string,
  tab?: string,
  token?: string,
  path?: string,
): string {
  if (!gateKey && !entityKey && !tab && !token && !path) return baseUrl;
  try {
    const resolved = new URL(baseUrl, window.location.href);
    if (path) {
      // In-app route reported by a routed iframe app (see DesktopContext
      // HAVEN_OS_ROUTE handling); sanitized before it ever reaches here.
      const basePath = resolved.pathname.replace(/\/+$/, "");
      resolved.pathname = `${basePath}${path}`;
    }
    if (gateKey) resolved.searchParams.set("gateKey", gateKey);
    if (entityKey) resolved.searchParams.set("entityKey", entityKey);
    if (tab) resolved.searchParams.set("tab", tab);
    if (token) resolved.searchParams.set("token", token);
    return resolved.toString();
  } catch {
    return baseUrl;
  }
}

interface IframePolicy {
  sandboxExtra: string[];
  allowTokens: string;
}

const IFRAME_POLICIES: Partial<Record<AppId, IframePolicy>> = {
  "haven-media": {
    sandboxExtra: ["allow-downloads"],
    allowTokens: "autoplay; fullscreen; clipboard-write",
  },
  "haven-bay": {
    sandboxExtra: ["allow-forms", "allow-downloads"],
    allowTokens: "clipboard-write",
  },
  fairhaven: {
    // allow-downloads: MediaView renders <a download> for comic/file posts;
    // without the token the sandboxed iframe cannot start downloads.
    sandboxExtra: ["allow-forms", "allow-downloads"],
    allowTokens: "clipboard-write",
  },
  redhaven: {
    sandboxExtra: ["allow-forms", "allow-downloads"],
    allowTokens: "clipboard-write",
  },
  feetonfire: {
    sandboxExtra: [],
    allowTokens: "autoplay; fullscreen; gamepad",
  },
  "haven-trade": {
    sandboxExtra: ["allow-forms", "allow-downloads"],
    allowTokens: "clipboard-write",
  },
};

function buildIframeSandbox(appId: AppId, baseUrl: string): string {
  const tokens = ["allow-scripts", "allow-popups", "allow-popups-to-tabs-only"];
  let sameOriginMount = false;
  try {
    sameOriginMount =
      new URL(baseUrl, window.location.href).origin === window.location.origin;
  } catch {
    sameOriginMount = true;
  }
  if (!sameOriginMount) tokens.push("allow-same-origin");
  tokens.push(...(IFRAME_POLICIES[appId]?.sandboxExtra ?? []));
  return tokens.join(" ");
}

export function AppContent({ window: win, app }: AppContentProps) {
  const { config } = useHavenKernel();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [iframeSlow, setIframeSlow] = useState(false);
  const [appOffline, setAppOffline] = useState(false);

  // If opening takes unusually long, say so plainly and offer the way out
  // right here (cross-origin frames give us no load error to show).
  useEffect(() => {
    if (iframeLoaded) return;
    setIframeSlow(false);
    const timer = window.setTimeout(() => setIframeSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, [iframeLoaded, retryKey]);

  const reloadIframe = () => {
    setIframeLoaded(false);
    setIframeSlow(false);
    setAppOffline(false);
    setRetryKey((k) => k + 1);
  };

  const mountKey = app.id as keyof typeof config.appMounts;
  const mountCfg = mountKey in config.appMounts ? config.appMounts[mountKey] : undefined;
  const isIframe = app.render.kind === "iframe" || Boolean(mountCfg);
  const fallbackUrl = app.render.kind === "iframe" ? app.render.url : "";
  const rawBaseUrl = mountCfg?.url || fallbackUrl;
  // Mount URLs come from localStorage settings: refuse non-http(s) schemes
  // (javascript:, data:, …) and fall back to the catalog URL. Relative
  // mounts (local dev) resolve against our own origin and pass.
  const baseUrl = (() => {
    if (!rawBaseUrl) return rawBaseUrl;
    try {
      const u = new URL(rawBaseUrl, window.location.href);
      return u.protocol === "http:" || u.protocol === "https:" ? rawBaseUrl : fallbackUrl;
    } catch {
      return fallbackUrl;
    }
  })();

  // Keep initial iframe src stable so updating launchParams on an already-open window
  // notifies the iframe via postMessage instead of reloading the entire app.
  const initialSrcRef = useRef<string | null>(null);
  const iframeSrc = useMemo(() => {
    if (!isIframe) return "";
    const next = buildIframeUrl(baseUrl, win.launchParams?.gateKey, win.launchParams?.entityKey, win.launchParams?.tab, win.launchParams?.token, win.launchParams?.path);
    if (initialSrcRef.current === null || !initialSrcRef.current.startsWith(baseUrl)) {
      initialSrcRef.current = next;
    }
    return initialSrcRef.current;
  }, [isIframe, baseUrl, win.launchParams?.gateKey, win.launchParams?.entityKey, win.launchParams?.tab, win.launchParams?.token, win.launchParams?.path]);

  // Forward deep-link changes (e.g. "Open in Fairhaven" from Gate Explorer) to an already-open iframe.
  // Also re-sent from the iframe's onLoad below: on a cold open this first effect
  // fires long before the framed app has registered its bridge listener, so the
  // deep link would be lost. The framed apps also read initial URL params; this
  // resend covers apps that only listen for the event.
  const sendOpenEntity = useCallback(() => {
    if (!isIframe) return;
    const gateKey = win.launchParams?.gateKey;
    const entityKey = win.launchParams?.entityKey;
    const tab = win.launchParams?.tab;
    const token = win.launchParams?.token;
    if (!gateKey && !entityKey && !tab && !token) return;
    const targetWin = iframeRef.current?.contentWindow;
    if (!targetWin) return;
    try {
      const targetOrigin = new URL(baseUrl, window.location.href).origin;
      targetWin.postMessage(
        {
          channel: HAVEN_OS_BRIDGE_CHANNEL,
          kind: "event",
          event: "openEntity",
          data: { gateKey, entityKey, tab, token },
        },
        targetOrigin,
      );
    } catch {
      // Ignore invalid mount URL
    }
  }, [isIframe, baseUrl, win.launchParams?.gateKey, win.launchParams?.entityKey, win.launchParams?.tab, win.launchParams?.token]);

  useEffect(() => {
    sendOpenEntity();
  }, [sendOpenEntity]);

  // Offline probe: a framed app whose page is gone (e.g. an unpublished or
  // lapsed domain answering a bare "404 / Short URL not found") otherwise
  // shows that raw gateway text inside the window with no way out. The app
  // hosts answer CORS `*`, so a plain probe can confirm HTTP >= 400 and swap
  // in a friendly panel. Any probe failure (CORS, network, timeout) is
  // inconclusive and changes nothing — a working app is never blocked.
  useEffect(() => {
    if (!isIframe || !baseUrl) return;
    let cancelled = false;
    let probeUrl: string;
    try {
      const u = new URL(baseUrl, window.location.href);
      u.search = "";
      u.hash = "";
      probeUrl = u.toString();
    } catch {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    void (async () => {
      try {
        const res = await fetch(probeUrl, {
          method: "GET",
          cache: "no-store",
          credentials: "omit",
          signal: controller.signal,
        });
        void res.body?.cancel().catch(() => undefined);
        if (!cancelled && res.status >= 400) setAppOffline(true);
      } catch {
        // Inconclusive — leave the iframe and its slow-load guidance alone.
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isIframe, baseUrl, retryKey]);

  if (isIframe) {
    return (
      <div className="app-iframe-wrap" style={{ position: "relative" }}>
        <div className="app-iframe-fallback">
          <span>
            {app.glyph} {app.name}
            {!iframeLoaded ? " — opening… (first load can take a few seconds)" : ""}
          </span>
          <button type="button" className="w98-button w98-button-sm" onClick={reloadIframe}>
            ↻ Reload
          </button>
          {!appOffline && (
            <a href={iframeSrc || baseUrl} target="_blank" rel="noopener noreferrer">
              Open in new tab ↗
            </a>
          )}
        </div>
        {/*
          sandbox residual risk (Slice 2): allow-scripts and allow-same-origin are combined
          deliberately for the listed cross-origin pinme.dev apps so the framed app keeps its
          own-origin storage and the haven-os:v1 bridge can authenticate ev.origin. A framed
          document served from the shell's own origin could remove this sandbox (scripts +
          same-origin escape); mounts must not point at the shell origin, and allow-same-origin
          is omitted when the mount origin equals the shell origin. Accepted residual risks:
          the framed app can run script in its own origin, submit forms and open
          popup-tabs only where its app entry grants them, trigger downloads where granted,
          and use only its listed allow= delegations. It cannot top-navigate the shell, open
          modals, or reach the parent DOM cross-origin. Per-app tokens are unverified against
          framed-app code (external to this repo); widen only per app on framed-owner evidence.
        */}
        {!iframeLoaded && (
          <div
            role="status"
            aria-live="polite"
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: "var(--theme-surface-variant, #c0c0c0)",
              zIndex: 2,
              textAlign: "center",
              padding: 16,
            }}
          >
            <div>
              <div style={{ fontSize: 28 }} aria-hidden="true">{app.glyph}</div>
              <div style={{ marginTop: 6 }}>
                {iframeSlow ? `${app.name} is taking a long time to open…` : `Opening ${app.name}…`}
              </div>
              <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>
                {iframeSlow
                  ? "It may be offline right now. Try reloading, or open it in a new tab (your unlocked folders won't carry over there)."
                  : "First load can take a few seconds. Still stuck? Use ↻ Reload above."}
              </div>
              {iframeSlow && (
                <div style={{ marginTop: 10, display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  <button type="button" className="w98-button w98-button-sm" onClick={reloadIframe}>
                    ↻ Reload
                  </button>
                  <a className="w98-button w98-button-sm" style={{ textDecoration: "none" }} href={iframeSrc || baseUrl} target="_blank" rel="noopener noreferrer">
                    Open in new tab ↗
                  </a>
                </div>
              )}
            </div>
          </div>
        )}
        {appOffline && (
          <div
            role="alert"
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: "var(--theme-surface-variant, #c0c0c0)",
              zIndex: 3,
              textAlign: "center",
              padding: 16,
            }}
          >
            <div>
              <div style={{ fontSize: 28 }} aria-hidden="true">{app.glyph}</div>
              <div style={{ marginTop: 6 }}>
                {app.name} isn&apos;t online right now
              </div>
              <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2, maxWidth: 340 }}>
                This app&apos;s page couldn&apos;t be reached — it may be offline or not
                published yet. Everything else on the desktop still works. Try reloading
                in a bit.
              </div>
              <div style={{ marginTop: 10 }}>
                <button type="button" className="w98-button w98-button-sm w98-button-primary" onClick={reloadIframe}>
                  ↻ Reload
                </button>
              </div>
            </div>
          </div>
        )}
        <iframe
          key={`${retryKey}:${iframeSrc}`}
          ref={iframeRef}
          onLoad={() => {
            setIframeLoaded(true);
            // The framed app may just have registered its bridge listener —
            // re-send any deep link so a cold open doesn't lose the file.
            sendOpenEntity();
          }}
          src={iframeSrc}
          title={app.name}
          className="app-iframe"
          sandbox={buildIframeSandbox(app.id, baseUrl)}
          referrerPolicy="strict-origin-when-cross-origin"
          allow={IFRAME_POLICIES[app.id]?.allowTokens || undefined}
        />
      </div>
    );
  }

  const NativeComponent = OS_NATIVE_APPS[app.id];
  if (!NativeComponent) {
    return (
      <div style={{ padding: 20, textAlign: "center" }}>
        <p>Hmm — {app.name} couldn&apos;t be opened.</p>
        <button type="button" className="w98-button" onClick={() => setRetryKey((k) => k + 1)}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <ErrorBoundary
      key={`${win.id}:${app.id}:${retryKey}`}
      scope={app.name}
      onReset={() => setRetryKey((k) => k + 1)}
    >
      <Suspense fallback={<div style={{ padding: 16 }}>Loading {app.name}…</div>}>
        <NativeComponent window={win} />
      </Suspense>
    </ErrorBoundary>
  );
}
