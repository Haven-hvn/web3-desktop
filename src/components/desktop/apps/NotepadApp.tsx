import { useEffect, useRef, useState } from "react";
import { useDesktop } from "../../../context/DesktopContext";
import type { WindowInstance } from "../../../hooks/useWindowManager";

const STORAGE_KEY = "haven-os:notepad:v1";

export default function NotepadApp({ window: win }: { window: WindowInstance }) {
  const { windowManager } = useDesktop();
  const textRef = useRef<HTMLTextAreaElement | null>(null);

  // Focus the textarea only while this window is the active one. A plain
  // autoFocus also fired when restored minimized/behind other windows,
  // silently routing keystrokes into an invisible Notepad.
  const isActive = windowManager.activeWindowId === win.id;
  useEffect(() => {
    if (isActive) textRef.current?.focus({ preventScroll: true });
  }, [isActive]);
  const [text, setText] = useState(() => {
    try {
      return (
        localStorage.getItem(STORAGE_KEY) ??
        "Notebook\n\nJot things down here — it saves on this device as you type."
      );
    } catch {
      return "";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, text);
    } catch {
      // ignore
    }
  }, [text]);

  // Two-step "New note" arm (native confirm() is blocked in sandboxes).
  const [confirmNew, setConfirmNew] = useState(false);
  const confirmTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(confirmTimerRef.current), []);
  const handleNewNote = () => {
    if (!confirmNew) {
      setConfirmNew(true);
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => setConfirmNew(false), 3000);
      return;
    }
    window.clearTimeout(confirmTimerRef.current);
    setConfirmNew(false);
    setText("");
  };

  return (
    <div className="app-shell">
      <textarea
        ref={textRef}
        className="w98-field mono"
        style={{ flex: 1, resize: "none", border: "none", padding: 8, outline: "none" }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Notepad text"
      />
      <div className="app-statusbar">
        <span>Saved on this device</span>
        <span className="mono">{text.length} characters</span>
        <button
          type="button"
          className="w98-button w98-button-sm"
          disabled={text.length === 0}
          onClick={handleNewNote}
        >
          {confirmNew ? "Clear it? Click again" : "New note"}
        </button>
      </div>
    </div>
  );
}
