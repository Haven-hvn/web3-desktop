import { useEffect, useRef, useState } from "react";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { useTheme } from "../../../context/ThemeProvider";
import type { WindowInstance } from "../../../hooks/useWindowManager";
import { probeArkiv } from "../../../kernel/arkiv";
import { ARKIV_PRESETS, DEFAULT_CONFIG } from "../../../kernel/config";
import { formatBytes, shortAddress } from "../../../kernel/protocol";

type SettingsTab = "networks" | "keyring" | "mounts" | "clippy" | "appearance";

const SETTINGS_TABS: [SettingsTab, string][] = [
  ["networks", "🌐 File Shelf & Networks"],
  ["keyring", "🔑 Unlocks & Storage"],
  ["mounts", "🧩 App Sources"],
  ["clippy", "📎 Chat Helper"],
  ["appearance", "🎨 Appearance"],
];

export default function ControlPanelApp({ window: win }: { window: WindowInstance }) {
  const {
    config,
    updateConfig,
    resetConfig,
    refreshUniverse,
    clearLocalArkivCache,
    mediaCacheStats,
    refreshMediaCacheStats,
    clearLocalMediaCache,
    unlockedKeys,
    forgetAllKeys,
    wallet,
    entities,
  } = useHavenKernel();
  const { themeId, setThemeId, themeList } = useTheme();
  const { windowManager } = useDesktop();

  const [tab, setTab] = useState<SettingsTab>(() => {
    // Deep links win; otherwise reopen on the last-used Settings tab.
    const fromLaunch = win.launchParams?.tab as SettingsTab | undefined;
    if (fromLaunch && SETTINGS_TABS.some(([id]) => id === fromLaunch)) return fromLaunch;
    try {
      const saved = localStorage.getItem("haven-os:settings-tab") as SettingsTab | null;
      if (saved && SETTINGS_TABS.some(([id]) => id === saved)) return saved;
    } catch {
      // ignore unavailable storage
    }
    return "networks";
  });
  useEffect(() => {
    try {
      localStorage.setItem("haven-os:settings-tab", tab);
    } catch {
      // ignore unavailable storage
    }
  }, [tab]);
  const [draft, setDraft] = useState(config);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Two-step reset arm (native confirm() is blocked in sandboxes).
  const [confirmReset, setConfirmReset] = useState(false);
  const resetTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(resetTimerRef.current), []);
  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    window.clearTimeout(resetTimerRef.current);
    setConfirmReset(false);
    resetConfig();
    setDraft(DEFAULT_CONFIG);
    setSavedMsg("Settings reset to defaults.");
    window.setTimeout(() => setSavedMsg(null), 3000);
  };

  const handleSave = () => {
    updateConfig(draft);
    setSavedMsg("Settings saved.");
    window.setTimeout(() => setSavedMsg(null), 3000);
  };

  const handleTestRpc = async () => {
    setProbeMsg("Checking the file shelf…");
    const res = await probeArkiv(draft);
    if (res.online) {
      setProbeMsg(
        `🟢 Connected! Latest block #${res.blockNumber?.toLocaleString()} · ${res.entityCount?.toLocaleString()} files listed (${res.rttMs}ms)`,
      );
    } else {
      setProbeMsg(`🔴 Couldn't connect: ${res.error}`);
    }
  };

  // Closing this window discards the draft — say so in the status bar
  // while there is anything unsaved, so edits aren't lost silently.
  const dirty = JSON.stringify(draft) !== JSON.stringify(config);

  const setMountUrl = (appKey: keyof typeof draft.appMounts, url: string) => {
    setDraft((prev) => ({
      ...prev,
      appMounts: {
        ...prev.appMounts,
        [appKey]: { url },
      },
    }));
  };

  return (
    <div className="app-shell">
      <div className="w98-tabs" role="tablist">
        {SETTINGS_TABS.map(([id, label]) => (
          <button
            key={id}
            id={`settings-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="settings-tabpanel"
            className="w98-tab"
            data-active={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        id="settings-tabpanel"
        className="app-main"
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        style={{ display: "flex", flexDirection: "column", gap: 10 }}
      >
        {tab === "networks" && (
          <>
            <fieldset className="w98-groupbox">
              <legend>Shared file shelf (advanced)</legend>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {ARKIV_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="w98-button w98-button-sm"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        arkivNetworkName: p.id === "rabdi" ? "Rabdi" : "Localhost",
                        arkivRpcUrl: p.rpcUrl,
                      }))
                    }
                  >
                    Preset: {p.name}
                  </button>
                ))}
                <button
                  type="button"
                  className="w98-button w98-button-sm w98-button-primary"
                  onClick={() => void handleTestRpc()}
                >
                  ⚡ Test shelf connection
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: 6, alignItems: "center" }}>
                <label htmlFor="cfg-net-name">Network name</label>
                <input
                  id="cfg-net-name"
                  className="w98-field"
                  value={draft.arkivNetworkName}
                  onChange={(e) => setDraft({ ...draft, arkivNetworkName: e.target.value })}
                />

                <label htmlFor="cfg-arkiv-rpc">Shelf address</label>
                <input
                  id="cfg-arkiv-rpc"
                  className="w98-field mono"
                  value={draft.arkivRpcUrl}
                  onChange={(e) => setDraft({ ...draft, arkivRpcUrl: e.target.value })}
                />

                <label htmlFor="cfg-arkiv-key">Shelf access key (optional)</label>
                <input
                  id="cfg-arkiv-key"
                  className="w98-field mono"
                  placeholder="Optional — raises the shelf's rate limit"
                  value={draft.arkivApiKey}
                  onChange={(e) => setDraft({ ...draft, arkivApiKey: e.target.value })}
                />

                <label htmlFor="cfg-max-records">Most files to list</label>
                <input
                  id="cfg-max-records"
                  type="number"
                  min={50}
                  max={5000}
                  step={50}
                  className="w98-field mono"
                  value={draft.maxArkivRecords}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxArkivRecords: Math.max(
                        50,
                        Math.min(5000, Math.floor(Number(e.target.value) || 500)),
                      ),
                    })
                  }
                />
              </div>
              {probeMsg && <div style={{ fontSize: 11, marginTop: 6 }}>{probeMsg}</div>}
            </fieldset>

            <fieldset className="w98-groupbox">
              <legend>Unlock helper &amp; file storage (advanced)</legend>
              <div style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: 6, alignItems: "center" }}>
                <label htmlFor="cfg-canister">Unlock helper address</label>
                <input
                  id="cfg-canister"
                  className="w98-field mono"
                  value={draft.havenAolCanisterId}
                  onChange={(e) => setDraft({ ...draft, havenAolCanisterId: e.target.value })}
                />

                <label htmlFor="cfg-icp">Helper server</label>
                <input
                  id="cfg-icp"
                  className="w98-field mono"
                  value={draft.icpHost}
                  onChange={(e) => setDraft({ ...draft, icpHost: e.target.value })}
                />

                <label htmlFor="cfg-synapse">Storage service address</label>
                <input
                  id="cfg-synapse"
                  className="w98-field mono"
                  value={draft.synapseBaseUrl}
                  onChange={(e) => setDraft({ ...draft, synapseBaseUrl: e.target.value })}
                />

                <label htmlFor="cfg-fil-net">Storage network</label>
                <select
                  id="cfg-fil-net"
                  className="w98-field"
                  value={draft.filecoinChainId}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      filecoinChainId: Number(e.target.value) === 314 ? 314 : 314159,
                    })
                  }
                >
                  <option value={314159}>Test storage</option>
                  <option value={314}>Main storage</option>
                </select>

                <label
                  style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                >
                  <input
                    id="cfg-fil-cdn"
                    type="checkbox"
                    checked={draft.synapseEnableCdn}
                    onChange={(e) => setDraft({ ...draft, synapseEnableCdn: e.target.checked })}
                  />
                  Faster downloads
                </label>

                <label htmlFor="cfg-ipfs">File server address</label>
                <input
                  id="cfg-ipfs"
                  className="w98-field mono"
                  value={draft.ipfsGateway}
                  onChange={(e) => setDraft({ ...draft, ipfsGateway: e.target.value })}
                />
              </div>
            </fieldset>
          </>
        )}

        {tab === "keyring" && (
          <>
            <fieldset className="w98-groupbox">
              <legend>Folders you&apos;ve unlocked ({unlockedKeys.length})</legend>
              <p style={{ margin: "0 0 8px", fontSize: 11 }}>
                Unlocked folders stay unlocked on this device, shared across Music & Video, the
                boards, games and My Files — sign once per folder (an unlock lasts about a
                month, and survives reloads) and everything here opens. Disconnecting your
                wallet or the button below forgets them.
              </p>
              {unlockedKeys.length === 0 ? (
                <div style={{ fontSize: 11, opacity: 0.7 }}>
                  <p style={{ margin: "0 0 8px" }}>No folders unlocked yet.</p>
                  <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("explorer")}>
                      💾 Open My Files
                    </button>
                    <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("wallet")}>
                      🔑 Open Wallet
                    </button>
                  </span>
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Chain</th>
                      <th>Token</th>
                      <th>Needs</th>
                      <th>Month</th>
                      <th>Holder</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unlockedKeys.map((k) => (
                      <tr key={k.cacheKey}>
                        <td className="mono">{k.chainVariant}</td>
                        <td className="mono">{shortAddress(k.tokenAddress)}</td>
                        <td className="mono">≥ {k.threshold}</td>
                        <td className="mono">#{k.epoch}</td>
                        <td className="mono">{shortAddress(k.unlockedBy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button type="button" className="w98-button" onClick={forgetAllKeys}>
                  🧹 Forget all unlocked folders
                </button>
              </div>
            </fieldset>

            <fieldset className="w98-groupbox">
              <legend>Shared file list</legend>
              <div style={{ fontSize: 12, marginBottom: 8 }}>
                Currently listed: <strong>{entities.length}</strong> files (the embedded apps
                share this same list) · Wallet:{" "}
                <strong className="mono">{wallet.address ?? "Guest"}</strong>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="w98-button"
                  onClick={() => void refreshUniverse()}
                >
                  🔄 Look for files again
                </button>
                <button
                  type="button"
                  className="w98-button"
                  onClick={clearLocalArkivCache}
                >
                  🗑️ Clear saved file list
                </button>
              </div>
            </fieldset>

            <fieldset className="w98-groupbox">
              <legend>Files saved on this device</legend>
              <div style={{ fontSize: 12, marginBottom: 8 }}>
                Saved files: <strong>{mediaCacheStats.count}</strong> · Using{" "}
                <strong className="mono">{formatBytes(mediaCacheStats.totalBytes)}</strong> of{" "}
                <strong className="mono">{formatBytes(mediaCacheStats.maxBytes)}</strong> space
                limit (shared with the embedded apps, oldest files drop off first).
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="w98-button"
                  onClick={() => void refreshMediaCacheStats()}
                >
                  🔄 Refresh counts
                </button>
                <button
                  type="button"
                  className="w98-button"
                  onClick={() => void clearLocalMediaCache()}
                >
                  🗑️ Clear saved files
                </button>
              </div>
            </fieldset>
          </>
        )}

        {tab === "mounts" && (
          <fieldset className="w98-groupbox">
            <legend>Where each app loads from (advanced)</legend>
            <p style={{ margin: "0 0 10px", fontSize: 11 }}>
              Each app window below loads from its own address and shares your wallet and
              unlocked folders (and cached files) with this desktop. Change only if you host
              your own copy; point any app to a custom or local address below.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(
                [
                  ["haven-media", "🎵 Music & Video"],
                  ["haven-bay", "📤 Share Files"],
                  ["fairhaven", "🍀 Imageboard"],
                  ["redhaven", "👽 Forums"],
                  ["feetonfire", "🔥 Dance Game"],
                  ["haven-trade", "📈 Trade"],
                ] as const
              ).map(([key, label]) => (
                <div
                  key={key}
                  className="w98-panel"
                  style={{ padding: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
                >
                  <strong style={{ minWidth: 210 }}>{label}</strong>
                  <input
                    className="w98-field mono"
                    style={{ flex: 1, minWidth: 200 }}
                    aria-label={`Where ${label} loads from`}
                    value={draft.appMounts[key].url}
                    onChange={(e) => setMountUrl(key, e.target.value)}
                  />
                  <button
                    type="button"
                    className="w98-button w98-button-sm"
                    disabled={draft.appMounts[key].url === DEFAULT_CONFIG.appMounts[key].url}
                    title={`Back to the default address (${DEFAULT_CONFIG.appMounts[key].url})`}
                    onClick={() => setMountUrl(key, DEFAULT_CONFIG.appMounts[key].url)}
                  >
                    Default
                  </button>
                </div>
              ))}
            </div>
          </fieldset>
        )}

        {tab === "appearance" && (
          <fieldset className="w98-groupbox">
            <legend>Theme &amp; startup</legend>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {themeList.map((t) => (
                <label
                  key={t.id}
                  style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}
                >
                  <input
                    type="radio"
                    name="theme"
                    checked={themeId === t.id}
                    onChange={() => setThemeId(t.id)}
                  />
                  <strong>{t.name}</strong>
                  <span style={{ fontSize: 11, opacity: 0.75 }}>— {t.description}</span>
                </label>
              ))}

              <hr style={{ width: "100%", borderColor: "var(--theme-border-dark)" }} />

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={draft.showDebugOverlay}
                  onChange={(e) => setDraft({ ...draft, showDebugOverlay: e.target.checked })}
                />
                Show window geometry debug overlay (ID / z-index / x,y / size)
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={draft.skipBootScreen}
                  onChange={(e) => setDraft({ ...draft, skipBootScreen: e.target.checked })}
                />
                Skip boot menu &amp; login dialog on next reload
              </label>
            </div>
          </fieldset>
        )}

        {tab === "clippy" && (
          <fieldset className="w98-groupbox">
            <legend>📎 Chat helper</legend>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={draft.clippyEnabled}
                  onChange={(e) => setDraft({ ...draft, clippyEnabled: e.target.checked })}
                />
                Show Clippy on desktop startup
              </label>

              <div className="form-row">
                <label htmlFor="cfg-clippy-env">Chat network:</label>
                <select
                  id="cfg-clippy-env"
                  className="w98-input"
                  value={draft.clippyXmtpEnv}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      clippyXmtpEnv: e.target.value === "dev" ? "dev" : "production",
                    })
                  }
                >
                  <option value="production">Main chat network</option>
                  <option value="dev">Test chat network</option>
                </select>
              </div>

              <div className="form-row">
                <label htmlFor="cfg-clippy-room">Chat room address:</label>
                <input
                  id="cfg-clippy-room"
                  type="text"
                  className="w98-input mono"
                  value={draft.clippyRoomUrl}
                  onChange={(e) => setDraft({ ...draft, clippyRoomUrl: e.target.value })}
                />
              </div>

              <div className="form-row">
                <label htmlFor="cfg-clippy-agent">Helper bot address (advanced):</label>
                <input
                  id="cfg-clippy-agent"
                  type="text"
                  className="w98-input mono"
                  value={draft.clippyAgentAddress}
                  onChange={(e) => setDraft({ ...draft, clippyAgentAddress: e.target.value })}
                />
              </div>

              <div className="form-row">
                <label htmlFor="cfg-clippy-relays">Presence helpers (comma-separated):</label>
                <input
                  id="cfg-clippy-relays"
                  type="text"
                  className="w98-input mono"
                  value={draft.clippyGunRelays}
                  onChange={(e) => setDraft({ ...draft, clippyGunRelays: e.target.value })}
                />
              </div>
            </div>
          </fieldset>
        )}
      </div>

      <div className="app-statusbar">
        <span role="status" aria-live="polite">
          {savedMsg ??
            (dirty
              ? "● Unsaved changes — Apply & Save, or closing discards them"
              : `File shelf: ${config.arkivNetworkName}`)}
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="w98-button w98-button-sm"
            onClick={handleReset}
          >
            {confirmReset ? "Reset? Click again" : "Reset Defaults"}
          </button>
          <button
            type="button"
            className="w98-button w98-button-sm w98-button-primary"
            onClick={handleSave}
          >
            💾 Apply &amp; Save
          </button>
        </div>
      </div>
    </div>
  );
}
