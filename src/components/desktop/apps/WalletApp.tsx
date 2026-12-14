import { useState } from "react";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { epochKeyringId } from "../../../kernel/gateKeyring";
import { CHAINS, currentEpochNow, shortAddress } from "../../../kernel/protocol";
import { plainErrorMessage } from "../../../lib/plainError";

export default function WalletApp() {
  const {
    wallet,
    connectWallet,
    setWatchAddress,
    disconnectWallet,
    gates,
    getGateMeta,
    recheckGateMemberships,
    unlockedKeys,
    unlockingGateKey,
    unlockGate,
    forgetAllKeys,
    refreshUniverse,
  } = useHavenKernel();
  const { windowManager } = useDesktop();

  const [watchInput, setWatchInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleConnect = async () => {
    setMsg(null);
    setBusy(true);
    try {
      await connectWallet();
    } catch (err) {
      setMsg(plainErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWatch = () => {
    setMsg(null);
    try {
      setWatchAddress(watchInput);
      setMsg(`Peeking at ${watchInput.trim()} — folders it can open are marked in My Files.`);
      windowManager.openApp("explorer");
    } catch {
      setMsg("That doesn't look like a wallet address.");
    }
  };

  const handleCheckAllGates = async () => {
    if (!wallet.address) {
      setMsg("Connect your wallet (or peek at an address) first — folder checks compare against your token balances.");
      return;
    }
    setMsg("Checking your tokens for every folder…");
    await recheckGateMemberships();
    setMsg("Done checking.");
  };

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <strong>🔑 Wallet</strong>
        <span className="badge" style={{ marginLeft: "auto" }}>
          {unlockedKeys.length} folder{unlockedKeys.length === 1 ? "" : "s"} unlocked
        </span>
      </div>

      <div className="app-main" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <fieldset className="w98-groupbox">
          <legend>Your wallet</legend>
          {wallet.address ? (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div>
                <div className="mono" style={{ fontWeight: "bold", fontSize: 13 }}>
                  {wallet.address}
                </div>
                <div style={{ fontSize: 11, opacity: 0.8 }}>
                  Via: {wallet.walletName}{" "}
                  {wallet.watchOnly ? "(View only — connect a wallet to unlock folders)" : `• on ${wallet.chainId ? CHAINS[wallet.chainId]?.name ?? "your network" : "your network"}`}
                </div>
              </div>
              <button type="button" className="w98-button" onClick={disconnectWallet}>
                Disconnect
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {/* No bare <appkit-button/> here: that custom element only
                    exists after the first openWalletModal() call registers
                    it, so clicking it beforehand silently did nothing. */}
                <button
                  type="button"
                  className="w98-button w98-button-primary"
                  disabled={busy}
                  onClick={() => void handleConnect()}
                >
                  Connect Wallet (QR)
                </button>
                <span style={{ fontSize: 11, opacity: 0.8 }}>
                  No wallet app handy? Use the QR button, or paste an address below just to peek.
                </span>
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  className="w98-field mono"
                  style={{ flex: 1 }}
                  placeholder="Paste an address to peek at its folders (view only)"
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
            </div>
          )}
          {msg && (
            <div role="status" aria-live="polite" style={{ fontSize: 11, marginTop: 6, color: "var(--theme-info)" }}>
              {msg}
            </div>
          )}
        </fieldset>

        <fieldset className="w98-groupbox">
          <legend>Locked folders ({gates.filter((g) => g.gate).length})</legend>
          <div style={{ marginBottom: 8, display: "flex", gap: 6 }}>
            <button
              type="button"
              className="w98-button w98-button-sm"
              onClick={() => void handleCheckAllGates()}
            >
              🔍 Check my folders
            </button>
            <button
              type="button"
              className="w98-button w98-button-sm"
              disabled={unlockedKeys.length === 0}
              onClick={forgetAllKeys}
            >
              🧹 Forget unlocked folders ({unlockedKeys.length})
            </button>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>Folder</th>
                <th>Network</th>
                <th>Needs</th>
                <th>You</th>
                <th>Unlocked?</th>
              </tr>
            </thead>
            <tbody>
              {gates.filter((g) => g.gate).length === 0 && (
                <tr>
                  <td colSpan={5} style={{ padding: 14, textAlign: "center", opacity: 0.85 }}>
                    <p style={{ margin: "0 0 8px" }}>
                      No locked folders found yet — files that need a token will show up here.
                    </p>
                    <button
                      type="button"
                      className="w98-button w98-button-sm"
                      onClick={() => void refreshUniverse()}
                    >
                      🔄 Refresh file list
                    </button>
                  </td>
                </tr>
              )}
              {gates
                .filter((g) => g.gate)
                .map((g) => {
                  const gate = g.gate!;
                  const meta = getGateMeta(gate);
                  const unlocked = unlockedKeys.some((k) => k.gateKey === g.gateKey);
                  return (
                    <tr key={g.gateKey}>
                      <td>
                        <strong>{meta?.symbol ?? g.slug}</strong>{" "}
                        <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                          {shortAddress(gate.tokenAddress)}
                        </span>
                      </td>
                      <td className="mono">{CHAINS[gate.chainId]?.shortName ?? gate.chainId}</td>
                      <td className="mono">≥ {gate.threshold}</td>
                      <td>
                        {meta?.isHolder === true ? (
                          <span className="badge badge-ok">✓ Member</span>
                        ) : meta?.isHolder === false ? (
                          <span className="badge badge-err">✗ Not a member</span>
                        ) : (
                          <span className="badge">Not checked</span>
                        )}
                      </td>
                      <td>
                        {unlocked ? (
                          <span className="badge badge-ok">🔓 Yes</span>
                        ) : (
                          <button
                            type="button"
                            className="w98-button w98-button-sm"
                            disabled={
                              unlockingGateKey ===
                              epochKeyringId(gate, gate.epoch ?? currentEpochNow())
                            }
                            onClick={async () => {
                              try {
                                setMsg(`Unlocking ${g.slug} — sign once in your wallet…`);
                                await unlockGate(gate, gate.epoch);
                                setMsg(`Unlocked ${g.slug}! It now opens in every app here.`);
                              } catch (err) {
                                setMsg(plainErrorMessage(err));
                              }
                            }}
                          >
                            {unlockingGateKey ===
                            epochKeyringId(gate, gate.epoch ?? currentEpochNow())
                              ? "Unlocking…"
                              : "🔑 Unlock once"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </fieldset>
      </div>

      <div className="app-statusbar">
        <span>Unlock once per folder — stays unlocked in every window here for about a month</span>
        <span className="mono">{unlockedKeys.length} unlocked</span>
      </div>
    </div>
  );
}
