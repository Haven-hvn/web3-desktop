import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { APP_CATALOG } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import type { WindowInstance } from "../../../hooks/useWindowManager";
import { AppContent } from "../apps/AppContent";

interface WindowFrameProps {
  window: WindowInstance;
}

const MIN_WIDTH = 280;
const MIN_HEIGHT = 180;
type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export function WindowFrame({ window: win }: WindowFrameProps) {
  const { windowManager, viewport, isMobile } = useDesktop();
  const { config } = useHavenKernel();
  const { activeWindowId } = windowManager;

  const dragRef = useRef<{
    mode: "move" | ResizeDir;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const isActive = activeWindowId === win.id;

  const startDrag = useCallback(
    (e: ReactPointerEvent, mode: "move" | ResizeDir) => {
      if (win.maximized && mode === "move") return;
      e.preventDefault();
      windowManager.focusWindow(win.id);
      dragRef.current = {
        mode,
        startX: e.clientX,
        startY: e.clientY,
        origX: win.x,
        origY: win.y,
        origW: win.width,
        origH: win.height,
      };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [win, windowManager],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const maxX = viewport.width - 80;
      const maxY = viewport.height - 60;

      if (drag.mode === "move") {
        windowManager.moveWindow(
          win.id,
          Math.min(Math.max(drag.origX + dx, -win.width + 80), maxX),
          Math.min(Math.max(drag.origY + dy, 0), maxY),
        );
        return;
      }

      let { origX: x, origY: y, origW: width, origH: height } = drag;
      if (drag.mode.includes("e")) width = Math.max(drag.origW + dx, MIN_WIDTH);
      if (drag.mode.includes("s")) height = Math.max(drag.origH + dy, MIN_HEIGHT);
      if (drag.mode.includes("w")) {
        width = Math.max(drag.origW - dx, MIN_WIDTH);
        x = drag.origX + (drag.origW - width);
      }
      if (drag.mode.includes("n")) {
        height = Math.max(drag.origH - dy, MIN_HEIGHT);
        y = drag.origY + (drag.origH - height);
      }
      windowManager.resizeWindow(win.id, { x, y, width, height });
    },
    [win, viewport, windowManager],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  useEffect(() => {
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
    };
  }, [onPointerMove, endDrag]);

  const frameRef = useRef<HTMLDivElement>(null);

  // A freshly opened window takes focus (the icon/button that launched it
  // stays focused behind the window otherwise, and the next Tab lands back
  // on the desktop grid). Skipped at boot restores once any window (or the
  // login field) already holds focus, so only the first window claims it.
  useEffect(() => {
    const active = document.activeElement;
    const inWindow = active instanceof HTMLElement && active.closest(".window-frame") !== null;
    const typing =
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLElement && active.isContentEditable);
    if (!inWindow && !typing) {
      frameRef.current?.focus({ preventScroll: true });
    }
    // Mount-only: subsequent activation is the user's own navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusNextTaskButton = () => {
    const next = document.querySelector<HTMLElement>('.task-button[data-active="true"]');
    if (next) next.focus({ preventScroll: true });
    else document.getElementById("start-menu-button")?.focus({ preventScroll: true });
  };

  // Closing the focused window by any path (Alt+F4, app-initiated) unmounts
  // the focused element and drops focus to <body>; hand it to the newly
  // active window's taskbar button (or Start) — never steal it from elsewhere.
  useEffect(() => {
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        focusNextTaskButton();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const app = APP_CATALOG[win.appId];
  const fullscreen = isMobile || win.maximized;
  const geometry = fullscreen
    ? { left: 0, top: 0, width: "100%", height: "100%" }
    : { left: win.x, top: win.y, width: win.width, height: win.height };

  return (
    <div
      className="w98-window window-frame"
      style={{
        ...geometry,
        zIndex: win.zIndex,
        // Hidden, not unmounted: display:none also drops it from tab order and
        // the accessibility tree, while the app inside keeps its state alive.
        ...(win.minimized ? { display: "none" } : undefined),
      }}
      onPointerDown={() => windowManager.focusWindow(win.id)}
      ref={frameRef}
      tabIndex={-1}
      role="article"
      aria-label={win.title}
      aria-hidden={win.minimized || undefined}
    >
      <div
        className={`w98-title-bar ${
          isActive ? "w98-title-bar-active" : "w98-title-bar-inactive"
        }`}
        onPointerDown={(e) => startDrag(e, "move")}
        onDoubleClick={() => windowManager.toggleMaximize(win.id)}
      >
        <span className="w98-title-bar-text">
          <span aria-hidden="true">{app.glyph}</span>
          <span>{win.title}</span>
        </span>
        <span className="w98-title-bar-controls">
          <button
            type="button"
            className="w98-title-button"
            aria-label="Minimize"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              windowManager.minimizeWindow(win.id);
              // display:none would drop the focused button to <body>; land
              // on this window's taskbar button instead.
              requestAnimationFrame(() => {
                document.getElementById(`task-${win.id}`)?.focus({ preventScroll: true });
              });
            }}
          >
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
              <rect x="1" y="7" width="7" height="2" fill="currentColor" />
            </svg>
          </button>
          {/* On mobile every window is already fullscreen — a Maximize toggle
              there only flips invisible state. */}
          {!isMobile && (
            <button
              type="button"
              className="w98-title-button"
              aria-label={win.maximized ? "Restore" : "Maximize"}
              aria-pressed={win.maximized}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => windowManager.toggleMaximize(win.id)}
            >
              <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
                <rect x="1" y="1" width="8" height="8" fill="none" stroke="currentColor" />
                <rect x="1" y="1" width="8" height="2" fill="currentColor" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="w98-title-button"
            aria-label="Close"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              windowManager.closeWindow(win.id);
              requestAnimationFrame(() => focusNextTaskButton());
            }}
          >
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </span>
      </div>

      <div className="w98-window-body window-body">
        <AppContent window={win} app={app} />
      </div>

      {config.showDebugOverlay && (
        <div className="window-debug-overlay" aria-hidden="true">
          <span>{win.appId}</span>
          <span>z:{win.zIndex}</span>
          {!fullscreen && (
            <span>
              {Math.round(win.x)},{Math.round(win.y)} {Math.round(win.width)}×
              {Math.round(win.height)}
            </span>
          )}
        </div>
      )}

      {!fullscreen &&
        (["n", "s", "e", "w", "ne", "nw", "se", "sw"] as ResizeDir[]).map((dir) => (
          <div
            key={dir}
            className={`resize-handle resize-${dir}`}
            onPointerDown={(e) => startDrag(e, dir)}
          />
        ))}
    </div>
  );
}
