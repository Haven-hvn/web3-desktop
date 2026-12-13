import { useEffect, useRef, useState } from "react";
import { START_MENU_CATEGORIES, type AppCategory } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { shortAddress } from "../../../kernel/protocol";
import { promptPwaInstall, usePwaInstallAvailable } from "../../../lib/pwaInstall";

interface StartMenuProps {
  onClose: () => void;
}

function categoryGlyph(category: AppCategory): string {
  switch (category) {
    case "Your Files":
      return "🪐";
    case "Boards & Chat":
      return "🍀";
    case "Music, Video & Games":
      return "🎵";
    case "Money":
      return "📈";
    case "Tools":
      return "⚙️";
    case "More Ideas":
      return "📦";
    default:
      return "📁";
  }
}

export function StartMenu({ onClose }: StartMenuProps) {
  const { apps, windowManager, isInstalled } = useDesktop();
  const { wallet } = useHavenKernel();
  const canInstall = usePwaInstallAvailable();
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = (name: string, ...texts: string[]) =>
    !q || [name, ...texts].join(" ").toLowerCase().includes(q);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      onClose();
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      document.getElementById("start-menu-button")?.focus();
      return;
    }
    if (e.key === "Enter" && document.activeElement === searchRef.current) {
      // Enter in the search box opens the first match (apps first, then the
      // footer shortcuts, in render order).
      e.preventDefault();
      menuRef.current
        ?.querySelector<HTMLButtonElement>("button.w98-menu-item:not(:disabled)")
        ?.click();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>("button.w98-menu-item") ?? [],
    );
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    const cur = idx === -1 ? (e.key === "ArrowDown" ? -1 : 0) : idx;
    const next =
      e.key === "ArrowDown"
        ? items[(cur + 1) % items.length]
        : items[(cur - 1 + items.length) % items.length];
    next?.focus();
  };

  const categoryApps = (cat: AppCategory) =>
    apps.filter(
      (a) => a.category === cat && matches(a.name, a.description, a.category, ...(a.handles ?? [])),
    );
  const anyMatch =
    START_MENU_CATEGORIES.some((c) => categoryApps(c).length > 0) ||
    matches("Settings") ||
    matches("Wallet") ||
    matches("About") ||
    matches("Two boards side by side") ||
    matches("Shut Down");

  return (
    <div
      ref={menuRef}
      className="w98-menu start-menu"
      role="menu"
      aria-label="Start Menu"
      onKeyDown={onMenuKeyDown}
    >
      <div className="start-menu-sidebar" aria-hidden="true">
        <div className="sideways-text">
          <strong>Desktop 98</strong>
          <small>Files · Boards · Games</small>
        </div>
      </div>

      <div className="start-menu-content">
        <div style={{ padding: "2px 8px 6px" }}>
          <input
            ref={searchRef}
            type="search"
            className="w98-field"
            style={{ width: "100%" }}
            placeholder="Search apps…"
            aria-label="Search apps"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {/* Flat list: every app is one click away — no flyout submenu to
            hunt through (categories are just headings now). */}
        <div>
          {START_MENU_CATEGORIES.map((category) => {
            const catApps = categoryApps(category);
            if (catApps.length === 0) return null;
            return (
              <div key={category} className="start-menu-category">
                <div className="start-menu-heading" aria-hidden="true">
                  <span className="menu-glyph">{categoryGlyph(category)}</span>
                  <span>{category}</span>
                </div>
                {catApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    className="w98-menu-item"
                    role="menuitem"
                    onClick={() => {
                      windowManager.openApp(app.id);
                      onClose();
                    }}
                  >
                    <span className="menu-glyph" aria-hidden="true">
                      {app.glyph}
                    </span>
                    <span>{app.name}</span>
                    {!isInstalled(app.id) && (
                      <span style={{ marginLeft: "auto", fontSize: 10, opacity: 0.65 }}>
                        install
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        {q && !anyMatch && (
          <div className="w98-menu-item" aria-disabled="true" style={{ cursor: "default", opacity: 0.7 }}>
            No apps match “{query.trim()}”
          </div>
        )}

        <div className="w98-menu-separator" style={{ marginTop: "auto" }} />

        {matches("Two boards side by side") && (
          <button
            type="button"
            role="menuitem"
            className="w98-menu-item"
            onClick={() => {
              windowManager.openSideBySide("fairhaven", "redhaven");
              onClose();
            }}
          >
            <span className="menu-glyph">🪟</span>
            <span>Two boards side by side</span>
          </button>
        )}

        {/* While searching, Settings/Wallet already appear in the app list
            above — these footer duplicates only show unfiltered. */}
        {!q && (
          <>
            <button
              type="button"
              role="menuitem"
              className="w98-menu-item"
              onClick={() => {
                windowManager.openApp("settings");
                onClose();
              }}
            >
              <span className="menu-glyph">⚙️</span>
              <span>Settings</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="w98-menu-item"
              onClick={() => {
                windowManager.openApp("wallet");
                onClose();
              }}
            >
              <span className="menu-glyph">🔑</span>
              <span>
                Wallet ({wallet.address ? shortAddress(wallet.address) : "not connected"})
              </span>
            </button>
          </>
        )}

        {matches("About") && (
          <button
            type="button"
            role="menuitem"
            className="w98-menu-item"
            onClick={() => {
              windowManager.openApp("about");
              onClose();
            }}
          >
            <span className="menu-glyph">🏛️</span>
            <span>About</span>
          </button>
        )}

        {canInstall && matches("Install Desktop 98") && (
          <button
            type="button"
            role="menuitem"
            className="w98-menu-item"
            onClick={() => {
              void promptPwaInstall();
              onClose();
            }}
          >
            <span className="menu-glyph">📲</span>
            <span>Install Desktop 98 on this device</span>
          </button>
        )}

        {matches("Shut Down") && (
          <button
            type="button"
            role="menuitem"
            className="w98-menu-item"
            onClick={() => {
              windowManager.openApp("shutdown", { centered: true });
              onClose();
            }}
          >
          <span className="menu-glyph" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="8" y1="2" x2="8" y2="8" />
              <path d="M4.2 4.6a5.2 5.2 0 1 0 7.6 0" />
            </svg>
          </span>
            <span>Shut Down…</span>
          </button>
        )}
      </div>
    </div>
  );
}
