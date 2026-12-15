import { useEffect, useMemo, useRef, useState } from "react";
import { APP_CATALOG, START_MENU_CATEGORIES, type AppCategory } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import type { WindowInstance } from "../../../hooks/useWindowManager";

const CATEGORIES: (AppCategory | "All")[] = ["All", ...START_MENU_CATEGORIES, "More Ideas"];

export default function MicrostoreApp({ window: win }: { window: WindowInstance }) {
  // Category + search persist, like every other app's view state.
  const [storePrefs] = useState(() => {
    const fallback = { category: "All" as AppCategory | "All", query: "" };
    try {
      const raw = localStorage.getItem("haven-os:microstore:v1");
      if (!raw) return fallback;
      const p = JSON.parse(raw) as { category?: unknown; query?: unknown };
      return {
        category:
          typeof p.category === "string" && (CATEGORIES as string[]).includes(p.category)
            ? (p.category as AppCategory | "All")
            : fallback.category,
        query: typeof p.query === "string" ? p.query.slice(0, 200) : fallback.query,
      };
    } catch {
      return fallback;
    }
  });
  const [category, setCategory] = useState<AppCategory | "All">(storePrefs.category);
  const [query, setQuery] = useState(storePrefs.query);
  useEffect(() => {
    const write = () => {
      try {
        localStorage.setItem("haven-os:microstore:v1", JSON.stringify({ category, query }));
      } catch {
        // ignore unavailable storage
      }
    };
    const t = window.setTimeout(write, 300);
    window.addEventListener("pagehide", write);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pagehide", write);
    };
  }, [category, query]);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // '/' jumps to the search box (unless already typing somewhere, or this
  // window isn't active — background windows must not steal keystrokes).
  const { installedIds, installApp, uninstallApp, windowManager } = useDesktop();
  const microstoreActiveRef = useRef(true);
  useEffect(() => {
    microstoreActiveRef.current = windowManager.activeWindowId === win.id;
  }, [windowManager.activeWindowId, win.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!microstoreActiveRef.current) return;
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
  // Uninstall removes the icon and closes open windows — a stray click
  // shouldn't do that. First click arms the button, second click confirms.
  const [confirmUninstallId, setConfirmUninstallId] = useState<string | null>(null);

  const results = useMemo(() => {
    const all = Object.values(APP_CATALOG).filter((app) => app.category !== "System");
    return all.filter(
      (app) =>
        (category === "All" || app.category === category) &&
        (app.name.toLowerCase().includes(query.toLowerCase()) ||
          app.description.toLowerCase().includes(query.toLowerCase()) ||
          (app.handles?.some((h) => h.toLowerCase().includes(query.toLowerCase())) ?? false)),
    );
  }, [category, query]);

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={`w98-button w98-button-sm ${category === c ? "w98-button-primary" : ""}`}
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {c}
          </button>
        ))}
        <input
          ref={searchRef}
          type="search"
          className="w98-field"
          style={{ marginLeft: "auto", minWidth: 160 }}
          placeholder="Search apps…  ( / )"
          aria-label="Search apps"
          aria-keyshortcuts="/"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="app-main" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="w98-panel" style={{ padding: 8, fontSize: 11 }}>
          <strong>App Store:</strong> install any app onto your desktop. Ready-to-use apps open
          right here; coming-soon ideas open their project page.
        </div>

        {results.map((app) => {
          const installed = installedIds.has(app.id);
          return (
            <div
              key={app.id}
              className="w98-panel"
              style={{
                padding: 8,
                display: "flex",
                alignItems: "center",
                gap: 10,
                background: "var(--theme-surface)",
              }}
            >
              <span style={{ fontSize: 24, width: 32, textAlign: "center" }}>{app.glyph}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <strong>{app.name}</strong>
                  <span className="badge">{app.category}</span>
                  {app.status === "built" ? (
                    <span className="badge badge-ok">Ready to use</span>
                  ) : (
                    <span className="badge badge-warn">Coming soon</span>
                  )}
                </div>
                <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>{app.description}</div>
              </div>

              <div style={{ display: "flex", gap: 4, flex: "none" }}>
                {installed && (
                  <button
                    type="button"
                    className="w98-button w98-button-sm w98-button-primary"
                    onClick={() => windowManager.openApp(app.id)}
                  >
                    Open
                  </button>
                )}
                {app.status === "proposed" ? (
                  <button
                    type="button"
                    className="w98-button w98-button-sm"
                    onClick={() => windowManager.openApp(app.id)}
                    title="Coming soon — this opens the project page"
                  >
                    View project ↗
                  </button>
                ) : installed ? (
                  <button
                    type="button"
                    className="w98-button w98-button-sm"
                    aria-pressed={confirmUninstallId === app.id}
                    onClick={() => {
                      if (confirmUninstallId === app.id) {
                        setConfirmUninstallId(null);
                        uninstallApp(app.id);
                      } else {
                        setConfirmUninstallId(app.id);
                      }
                    }}
                  >
                    {confirmUninstallId === app.id ? "Really remove?" : "Uninstall"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="w98-button w98-button-sm"
                    onClick={() => installApp(app.id)}
                  >
                    Install
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {results.length === 0 && (
          <div style={{ padding: 20, textAlign: "center", opacity: 0.7 }}>
            <p style={{ margin: "0 0 10px" }}>No apps match your search.</p>
            <button
              type="button"
              className="w98-button w98-button-sm"
              onClick={() => {
                setQuery("");
                setCategory("All");
              }}
            >
              Show every app
            </button>
          </div>
        )}
      </div>

      <div className="app-statusbar">
        <span>{results.length} app{results.length === 1 ? "" : "s"}</span>
        <span>{installedIds.size} on your desktop</span>
      </div>
    </div>
  );
}
