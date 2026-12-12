import { useEffect, useRef, useState } from "react";
import { START_MENU_CATEGORIES, type AppCategory } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { shortAddress } from "../../../kernel/protocol";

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
  const [openCategory, setOpenCategory] = useState<AppCategory | null>("Your Files");
  const menuRef = useRef<HTMLDivElement>(null);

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
    menuRef.current?.querySelector<HTMLButtonElement>("button.w98-menu-item")?.focus();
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
    if (
      e.key !== "ArrowDown" &&
      e.key !== "ArrowUp" &&
      e.key !== "ArrowRight" &&
      e.key !== "ArrowLeft"
    )
      return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>("button.w98-menu-item") ?? [],
    );
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const cur = idx === -1 ? (e.key === "ArrowDown" ? -1 : 0) : idx;
      const next =
        e.key === "ArrowDown"
          ? items[(cur + 1) % items.length]
          : items[(cur - 1 + items.length) % items.length];
      next?.focus();
      return;
    }
    const current = items[idx];
    if (!current) return;
    if (e.key === "ArrowRight" && current.getAttribute("aria-expanded") !== null) {
      if (current.getAttribute("aria-expanded") === "false") current.click();
      requestAnimationFrame(() =>
        menuRef.current
          ?.querySelector<HTMLButtonElement>(".start-submenu .w98-menu-item")
          ?.focus(),
      );
    }
    if (e.key === "ArrowLeft" && current.closest(".start-submenu")) {
      const catBtn = current
        .closest(".start-menu-category")
        ?.querySelector<HTMLButtonElement>("button.w98-menu-item");
      catBtn?.focus();
      catBtn?.click();
    }
  };

  const categoryApps = (cat: AppCategory) => apps.filter((a) => a.category === cat);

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
        <div>
          {START_MENU_CATEGORIES.map((category) => {
            const catApps = categoryApps(category);
            const isOpen = openCategory === category;
            return (
              <div key={category} className="start-menu-category">
                <button
                  type="button"
                  className="w98-menu-item"
                  role="menuitem"
                  aria-expanded={isOpen}
                  onClick={() => setOpenCategory(isOpen ? null : category)}
                >
                  <span className="menu-glyph" aria-hidden="true">
                    {categoryGlyph(category)}
                  </span>
                  <span>{category}</span>
                  <span className="submenu-arrow" aria-hidden="true">
                    ▶
                  </span>
                </button>
                {isOpen && (
                  <div className="start-submenu w98-menu" role="menu">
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
                )}
              </div>
            );
          })}
        </div>

        <div className="w98-menu-separator" style={{ marginTop: "auto" }} />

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
      </div>
    </div>
  );
}
