import { useEffect } from "react";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";

const TITLE_ASCII = `
┌──────────────────────────────┐
│         DESKTOP  98          │
└──────────────────────────────┘
`;

export function BootMenu() {
  const { setPhase } = useDesktop();
  const { arkivProbe } = useHavenKernel();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enter on a focused option activates THAT option natively — the
      // global Enter shortcut must not also fire and override the choice
      // (e.g. Enter on "3. DOS screen" landing on the splash instead).
      if (e.key === "Enter" && e.target instanceof HTMLButtonElement) return;
      if (e.key === "1" || e.key === "Enter") setPhase("workspace");
      if (e.key === "2") setPhase("splash");
      if (e.key === "3") setPhase("bsod");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPhase]);

  return (
    <div className="boot-menu">
      <pre className="boot-ascii" aria-hidden="true">
        {TITLE_ASCII}
      </pre>
      <h1 className="boot-title">Desktop 98 — Startup Menu</h1>
      <div className="boot-meta">
        {arkivProbe
          ? arkivProbe.online
            ? `Files online: connected ✓ (${arkivProbe.entityCount?.toLocaleString() ?? "?"} files listed)`
            : "Files online: can't reach the shelf right now — you can still look around"
          : "Looking for the shared files…"}
        <br />
        Locked folders open with your wallet. Everything else just opens.
      </div>
      <div className="boot-divider" />
      <button type="button" className="boot-option" autoFocus aria-keyshortcuts="1" onClick={() => setPhase("workspace")}>
        1. Quick start — look around as guest
      </button>
      <button type="button" className="boot-option" aria-keyshortcuts="2" onClick={() => setPhase("splash")}>
        2. Start Desktop — connect wallet first
      </button>
      <button type="button" className="boot-option" aria-keyshortcuts="3" onClick={() => setPhase("bsod")}>
        3. Retro corner: visit the old DOS screen
      </button>
      <div className="boot-divider" />
      <div className="boot-meta">Press 1, 2 or 3 — or click. Next time you&apos;ll land straight on the desktop.</div>
    </div>
  );
}
