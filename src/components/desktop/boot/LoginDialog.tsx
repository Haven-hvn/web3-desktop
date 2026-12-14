import { useState } from "react";
import { markEntered, useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { shortAddress } from "../../../kernel/protocol";
import { plainErrorMessage } from "../../../lib/plainError";

export function LoginDialog() {
  const { setPhase, windowManager } = useDesktop();
  const { discoveredWallets, connectWallet, setWatchAddress, wallet, config } = useHavenKernel();
  const [watchInput, setWatchInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    try {
      await connectWallet();
      setPhase("workspace");
    } catch (err) {
      setError(plainErrorMessage(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleWatch = () => {
    setError(null);
    try {
      setWatchAddress(watchInput);
      // Peeking is a "show me the folders" intent: land in My Files (where
      // the peeked address's folders are listed) instead of the generic
      // welcome. Marking entered first keeps Workspace from also auto-
      // opening the welcome window on top.
      markEntered();
      windowManager.openApp("explorer", { centered: true });
      setPhase("workspace");
    } catch (err) {
      setError("That doesn't look like a wallet address.");
    }
  };

  return (
    <div className="login-screen" role="dialog" aria-label="Welcome">
      <div className="login-window w98-window">
        <div className="w98-title-bar w98-title-bar-active">
          <span className="w98-title-bar-text">🔑 Welcome to Desktop 98</span>
          <span />
        </div>
        <div className="login-body">
          <div className="login-header-row">
            <span className="login-key-icon" aria-hidden="true">
              🏛️
            </span>
            <div>
              <strong>Connect your wallet — or just look around</strong>
              <div style={{ fontSize: 11, opacity: 0.8, marginTop: 3 }}>
                Connecting lets you open locked folders you own everywhere on this desktop —
                music, boards and games — with one signature per folder. No wallet? Browse as a
                guest and connect anytime later.
              </div>
            </div>
          </div>

          {wallet.address && (
            <div className="w98-panel" style={{ padding: 8, fontSize: 11 }}>
              Wallet connected: <strong className="mono">{shortAddress(wallet.address)}</strong> (
              {wallet.walletName})
            </div>
          )}

          <div className="login-actions">
            <button
              type="button"
              autoFocus
              className="w98-button w98-button-primary"
              disabled={connecting}
              onClick={handleConnect}
            >
              {connecting
                ? "Connecting…"
                : discoveredWallets.length > 0
                  ? `🦊 Connect ${discoveredWallets[0].name}`
                  : "🦊 Connect Wallet"}
            </button>
            <button
              type="button"
              className="w98-button"
              onClick={() => setPhase("workspace")}
            >
              👤 Continue as Guest
            </button>
          </div>

          <fieldset className="w98-groupbox">
            <legend>Just peeking — check what an address can open</legend>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                className="w98-field mono"
                style={{ flex: 1 }}
                placeholder="Paste an address (0x…) to see what it can open — view only"
                aria-label="Address to peek at"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={watchInput}
                onChange={(e) => setWatchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && watchInput.trim()) handleWatch();
                }}
              />
              <button
                type="button"
                className="w98-button"
                disabled={!watchInput.trim()}
                onClick={handleWatch}
              >
                View folders
              </button>
            </div>
          </fieldset>

          {error && (
            <div role="alert" style={{ color: "var(--theme-error)", fontSize: 11 }}>
              ⚠ {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
