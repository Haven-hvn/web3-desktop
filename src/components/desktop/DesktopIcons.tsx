import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { AppDefinition } from "../../config/apps";

interface DesktopIconsProps {
  apps: AppDefinition[];
  columns: number;
  selection: Set<string>;
  onToggleSelect: (id: string, additive: boolean) => void;
  onOpen: (app: AppDefinition) => void;
  onRemove?: (app: AppDefinition) => void;
}

export const DesktopIcons = memo(function DesktopIcons({
  apps,
  columns,
  selection,
  onToggleSelect,
  onOpen,
  onRemove,
}: DesktopIconsProps) {
  const cellW = 86;
  const cellH = 84;
  // Touch has no reliable double-tap, so a single tap opens there. With a
  // mouse, the first click selects (like '98) and a click on the already
  // selected icon opens it — no strict double-click timing to miss, and a
  // real double-click still works via onDoubleClick below.
  const lastPointerType = useRef<string>("");
  const wasSelectedRef = useRef(false);
  const [menu, setMenu] = useState<{ app: AppDefinition; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      setMenu(null);
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      document.getElementById(`icon-${menu?.app.id}`)?.focus();
      setMenu(null);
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

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>, app: AppDefinition) => {
    e.stopPropagation();
    lastPointerType.current = e.pointerType;
    // Capture selection BEFORE this click toggles it: a click landing on an
    // icon that was already selected means "open it" (see onClick).
    wasSelectedRef.current = selection.has(app.id) && !e.ctrlKey && !e.metaKey;
    onToggleSelect(app.id, e.ctrlKey || e.metaKey);
  };

  return (
    <>
      {apps.map((app, index) => {
        const col = Math.floor(index / columns);
        const row = index % columns;
        return (
          <button
            key={app.id}
            id={`icon-${app.id}`}
            data-icon-id={app.id}
            type="button"
            className="w98-desktop-icon"
            data-selected={selection.has(app.id)}
            style={{
              position: "absolute",
              left: 6 + col * cellW,
              top: 6 + row * cellH,
              zIndex: 1,
            }}
            onPointerDown={(e) => handlePointerDown(e, app)}
            onClick={() => {
              if (lastPointerType.current === "touch" || wasSelectedRef.current) onOpen(app);
            }}
            onDoubleClick={() => onOpen(app)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenu({
                app,
                x: Math.min(e.clientX, Math.max(0, window.innerWidth - 195)),
                y: Math.min(e.clientY, Math.max(0, window.innerHeight - 120)),
              });
            }}
            onKeyDown={(e) => {
              // Arrow keys walk the icon grid (columns prop = rows per column:
              // Down/Up move within a column, Left/Right jump a full column).
              if (
                e.key === "ArrowDown" ||
                e.key === "ArrowUp" ||
                e.key === "ArrowLeft" ||
                e.key === "ArrowRight"
              ) {
                e.preventDefault();
                const delta =
                  e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" ? columns : -columns;
                const target = apps[index + delta];
                if (target) document.getElementById(`icon-${target.id}`)?.focus();
                return;
              }
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen(app);
              }
            }}
            title={`${app.description}\nClick again (or double-click) to open.`}
            aria-label={app.name}
          >
            <span className="icon-img" role="img" aria-hidden="true">
              {app.glyph}
            </span>
            <span className="icon-label">{app.name}</span>
          </button>
        );
      })}
      {menu && (
        <div
          ref={menuRef}
          className="w98-menu"
          role="menu"
          aria-label={menu.app.name}
          onKeyDown={onMenuKeyDown}
          style={{
            position: "fixed",
            left: menu.x,
            top: menu.y,
            zIndex: 80,
            minWidth: 180,
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="w98-menu-item"
            autoFocus
            onClick={() => {
              setMenu(null);
              onOpen(menu.app);
            }}
          >
            <span className="menu-glyph" aria-hidden="true">
              {menu.app.glyph}
            </span>
            <span>Open</span>
          </button>
          {onRemove && (
            <>
              <div className="w98-menu-separator" />
              <button
                type="button"
                role="menuitem"
                className="w98-menu-item"
                onClick={() => {
                  setMenu(null);
                  onRemove(menu.app);
                }}
              >
                <span className="menu-glyph" aria-hidden="true">
                  🗑️
                </span>
                <span>Remove from desktop</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
});
