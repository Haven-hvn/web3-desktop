import { hasEnteredBefore, useDesktop } from "../../../context/DesktopContext";

export function ShutdownScreen() {
  const { setPhase } = useDesktop();
  return (
    <div className="shutdown-screen">
      <div className="shutdown-box">
        <div className="shutdown-message">
          It is now safe to close your browser tab.
          <br />
          Your files live on the shared shelf — they'll be here when you come back.
        </div>
        <div style={{ marginTop: 28 }}>
          <button type="button" className="w98-button" onClick={() => setPhase(hasEnteredBefore() ? "workspace" : "boot-menu")}>
            Restart Desktop 98
          </button>
        </div>
      </div>
    </div>
  );
}
