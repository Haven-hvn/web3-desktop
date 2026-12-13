import { hasEnteredBefore, useDesktop } from "../../../context/DesktopContext";

export function ShutdownScreen() {
  const { setPhase, windowManager } = useDesktop();
  const restart = () => {
    // Restart means a clean desktop — windows from before shutdown
    // should not still be open behind the boot screens.
    windowManager.windows.forEach((w) => windowManager.closeWindow(w.id));
    setPhase(hasEnteredBefore() ? "workspace" : "boot-menu");
  };
  return (
    <div className="shutdown-screen">
      <div className="shutdown-box">
        <div className="shutdown-message">
          It is now safe to close your browser tab.
          <br />
          Your files live on the shared shelf — they'll be here when you come back.
        </div>
        <div style={{ marginTop: 28 }}>
          <button type="button" className="w98-button" onClick={restart}>
            Restart Desktop 98
          </button>
        </div>
      </div>
    </div>
  );
}
