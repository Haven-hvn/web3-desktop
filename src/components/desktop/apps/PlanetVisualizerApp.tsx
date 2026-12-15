import { useEffect, useMemo, useState } from "react";
import { APP_CATALOG, type AppId } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import {
  CHAINS,
  getCompatibleApps,
  shortAddress,
  shortKey,
} from "../../../kernel/protocol";
import { copyTextToClipboard } from "../../../lib/copyText";

const TARGET_APPS: { id: AppId; label: string; analogy: string; color: string }[] = [
  { id: "haven-media", label: "Music & Video", analogy: "songs & videos", color: "#0ea5e9" },
  { id: "fairhaven", label: "Imageboard", analogy: "fast scrolling board", color: "#22c55e" },
  { id: "redhaven", label: "Forums", analogy: "topics ranked by votes", color: "#f97316" },
  { id: "feetonfire", label: "Dance Game", analogy: "the arrow-key dance game", color: "#ef4444" },
  { id: "explorer", label: "My Files", analogy: "browse everything", color: "#a855f7" },
];

export default function PlanetVisualizerApp() {
  const { openWith, windowManager } = useDesktop();
  const { entities, gates, arkivProbe, loadingUniverse, refreshUniverse, unlockedKeys } =
    useHavenKernel();
  const [selectedEntityKey, setSelectedEntityKey] = useState<string | null>(() => {
    try {
      return localStorage.getItem("haven-os:welcome-planet") || null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!selectedEntityKey) return;
    try {
      localStorage.setItem("haven-os:welcome-planet", selectedEntityKey);
    } catch {
      // ignore unavailable storage
    }
  }, [selectedEntityKey]);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);

  const sampleEntities = useMemo(() => {
    // Show a diverse mix of groups (video, board, dance/file, etc.), but lead
    // with files open to everyone: a first-timer's first click shouldn't hit
    // the "connect a wallet to unlock" wall before seeing the desktop work.
    const ordered = [
      ...entities.filter((e) => e.sealedMask === 0),
      ...entities.filter((e) => e.sealedMask > 0),
    ];
    const picked: typeof entities = [];
    const seenGroups = new Set<string>();
    for (const e of ordered) {
      if (!seenGroups.has(e.grp) && picked.length < 8) {
        picked.push(e);
        seenGroups.add(e.grp);
      }
    }
    for (const e of ordered) {
      if (picked.length >= 10) break;
      if (!picked.includes(e)) picked.push(e);
    }
    return picked;
  }, [entities]);

  const activeEntity =
    sampleEntities.find((e) => e.key === selectedEntityKey) ?? sampleEntities[0] ?? null;
  const activeApps = activeEntity ? getCompatibleApps(activeEntity) : [];

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <strong>👋 Welcome — how this desktop works</strong>
        <span className="badge badge-info">
          {arkivProbe?.online ? "● Files online" : "○ Connecting…"}
        </span>
        <span className="badge">{entities.length} files online</span>
        <span className="badge">{gates.length} locked folders</span>
        <span className="badge">{unlockedKeys.length} unlocked by you</span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="w98-button w98-button-sm w98-button-primary"
            onClick={() =>
              windowManager.openSideBySide("fairhaven", "redhaven", {
                gateKey: activeEntity?.gateKey,
              })
            }
          >
            🪟 Two boards side by side
          </button>
          <button
            type="button"
            className="w98-button w98-button-sm"
            disabled={loadingUniverse}
            onClick={() => void refreshUniverse()}
          >
            {loadingUniverse ? "Looking…" : "🔄 Refresh"}
          </button>
        </div>
      </div>

      <div className="app-main" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          className="w98-panel"
          style={{
            padding: 12,
            background: "linear-gradient(135deg, #0b1220 0%, #111c2d 60%, #191321 100%)",
            color: "#e6edf3",
          }}
        >
          <div style={{ fontSize: 12, marginBottom: 10, opacity: 0.9 }}>
            <strong>Same files everywhere:</strong> every app opens the <strong>same shared files</strong>.
            Pick one below and open it anywhere — no account needed. Locked folders need a wallet
            with the right token; unlock once and they stay open here.{" "}
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
              <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("haven-media")}>🎵 Play something</button>
              <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("fairhaven")}>🍀 Read the board</button>
              <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("haven-bay")}>📤 Share a file</button>
              <button type="button" className="w98-button w98-button-sm" onClick={() => windowManager.openApp("wallet")}>🔑 Connect wallet</button>
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))",
              gap: 12,
              alignItems: "stretch",
            }}
          >
            {/* Column 1: 4 Public Networks */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="mono" style={{ fontSize: 10, color: "#7dd3fc", letterSpacing: 1 }}>
                BEHIND THE SCENES
              </div>
              <div
                style={{
                  border: "1px solid #334155",
                  background: "rgba(15,23,42,0.75)",
                  padding: 8,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#5eead4" }}>🗂️ The shared file shelf</div>
                <div className="mono" style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>
                  {arkivProbe?.online
                    ? `${arkivProbe.entityCount?.toLocaleString()} files listed, updated live`
                    : "Connecting…"}
                </div>
              </div>
              <div
                style={{
                  border: "1px solid #334155",
                  background: "rgba(15,23,42,0.75)",
                  padding: 8,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#93c5fd" }}>🔒 Locked folders</div>
                <div className="mono" style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>
                  Some folders need a token to open.
                  <br />
                  {gates.length} locked folder{gates.length === 1 ? "" : "s"} found
                </div>
              </div>
              <div
                style={{
                  border: "1px solid #334155",
                  background: "rgba(15,23,42,0.75)",
                  padding: 8,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#fcd34d" }}>🔑 Your unlocks</div>
                <div className="mono" style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>
                  {unlockedKeys.length} folder{unlockedKeys.length === 1 ? "" : "s"} unlocked on this device.
                  <br />
                  Unlock once — every window here can open them.
                </div>
              </div>
              <div
                style={{
                  border: "1px solid #334155",
                  background: "rgba(15,23,42,0.75)",
                  padding: 8,
                }}
              >
                <div style={{ fontWeight: "bold", color: "#fda4af" }}>💾 The files themselves</div>
                <div className="mono" style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>
                  Stored online and fetched when you open them.
                </div>
              </div>
            </div>

            {/* Column 2: Live Haven Entities */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="mono" style={{ fontSize: 10, color: "#5eead4", letterSpacing: 1 }}>
                FILES ONLINE — PICK ONE
              </div>
              <div
                style={{
                  border: "1px solid #334155",
                  background: "rgba(2,6,23,0.7)",
                  padding: 6,
                  flex: 1,
                  maxHeight: 270,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                {sampleEntities.length === 0 && (
                  <div style={{ padding: 12, fontSize: 11, opacity: 0.75 }}>
                    {loadingUniverse ? (
                      "Looking for shared files…"
                    ) : (
                      <>
                        <p style={{ margin: "0 0 8px" }}>
                          No files listed yet — they appear as people share them.
                        </p>
                        <button
                          type="button"
                          className="w98-button w98-button-sm"
                          onClick={() => void refreshUniverse()}
                        >
                          🔄 Refresh
                        </button>
                      </>
                    )}
                  </div>
                )}
                {sampleEntities.map((e) => {
                  const selected = activeEntity?.key === e.key;
                  const chainName = e.gate ? CHAINS[e.gate.chainId]?.shortName ?? e.gate.chainId : "OPEN";
                  return (
                    <button
                      key={e.key}
                      type="button"
                      onClick={() => setSelectedEntityKey(e.key)}
                      style={{
                        textAlign: "left",
                        padding: "6px 8px",
                        border: selected ? "1px solid #5eead4" : "1px solid #1e293b",
                        background: selected ? "rgba(94, 234, 212, 0.16)" : "rgba(15, 23, 42, 0.65)",
                        color: "#f1f5f9",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                        <strong
                          style={{
                            fontSize: 12,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {e.title}
                        </strong>
                        <span className="mono" style={{ fontSize: 10, color: "#5eead4" }}>
                          {chainName}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: 10, opacity: 0.75, marginTop: 2 }}>
                        {e.sealedMask > 0 ? "🔒 locked folder" : "🌐 open to everyone"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Column 3: Compatible Desktop Apps */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="mono" style={{ fontSize: 10, color: "#fb923c", letterSpacing: 1 }}>
                OPEN IT IN…
              </div>
              {TARGET_APPS.map((t) => {
                const compatible = activeEntity ? activeApps.includes(t.id as never) : true;
                const appDef = APP_CATALOG[t.id];
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={Boolean(activeEntity) && !compatible}
                    title={
                      activeEntity && !compatible
                        ? `${t.label} can't open this kind of file`
                        : undefined
                    }
                    onClick={() =>
                      openWith(t.id, {
                        gateKey: activeEntity?.gateKey,
                        entityKey: activeEntity?.key,
                      })
                    }
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "7px 9px",
                      textAlign: "left",
                      cursor: "pointer",
                      border: compatible ? `1px solid ${t.color}` : "1px solid #1e293b",
                      background: compatible ? `${t.color}22` : "rgba(15,23,42,0.4)",
                      color: "#f8fafc",
                      opacity: compatible ? 1 : 0.45,
                    }}
                  >
                    <span style={{ fontSize: 20 }}>{appDef.glyph}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: "bold", fontSize: 12 }}>{t.label}</div>
                      <div style={{ fontSize: 10, opacity: 0.8 }}>{t.analogy}</div>
                    </div>
                    <span className="mono" style={{ fontSize: 10 }}>
                      {compatible ? "OPEN →" : "—"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Selected Entity Wire Proof */}
        {activeEntity && (
          <fieldset className="w98-groupbox">
            <legend>
              Same file, {activeApps.length} app{activeApps.length === 1 ? "" : "s"} that can open it
            </legend>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {activeEntity.gate ? (
                <span className="badge badge-warn">
                  🔒 Locked folder — needs its token to open
                </span>
              ) : (
                <span className="badge badge-ok">🌐 Open to everyone</span>
              )}
              <details>
                <summary style={{ cursor: "pointer", fontSize: 11, opacity: 0.8 }}>
                  File details (techy)
                </summary>
                <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                  <span className="badge mono">file id: {shortKey(activeEntity.key)}</span>
                  <span className="badge badge-info mono">kind: {activeEntity.grp}</span>
                  <span className="badge mono">format: {activeEntity.mimeType}</span>
                  <span className="badge mono">shared by: {shortAddress(activeEntity.owner)}</span>
                  {activeEntity.gate && (
                    <span className="badge badge-warn mono">
                      locked on {CHAINS[activeEntity.gate.chainId]?.shortName ?? activeEntity.gate.chainId}:{" "}
                      {shortAddress(activeEntity.gate.tokenAddress)} ≥ {activeEntity.gate.threshold}
                    </span>
                  )}
                </span>
              </details>
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              {activeApps.map((appId) => (
                <button
                  key={appId}
                  type="button"
                  className="w98-button w98-button-sm"
                  onClick={() =>
                    openWith(appId, {
                      gateKey: activeEntity.gateKey,
                      entityKey: activeEntity.key,
                    })
                  }
                >
                  {APP_CATALOG[appId].glyph} Open in {APP_CATALOG[appId].name}
                </button>
              ))}
              <button
                type="button"
                className="w98-button w98-button-sm"
                onClick={async () => {
                  const targetAppId = activeApps[0] ?? "explorer";
                  const url = new URL(window.location.href);
                  url.search = "";
                  url.searchParams.set("app", targetAppId);
                  url.searchParams.set("entityKey", activeEntity.key);
                  if (activeEntity.gateKey) url.searchParams.set("gateKey", activeEntity.gateKey);
                  if (targetAppId === "haven-trade") url.searchParams.set("tab", "mint");
                  if (await copyTextToClipboard(url.toString())) {
                    setLinkMsg(`Link copied — it opens this file in ${APP_CATALOG[targetAppId].name}.`);
                  } else {
                    // No native prompt: it's blocked in sandboxed embeds.
                    // The URL is selectable text in the message line below.
                    setLinkMsg(`Couldn't copy automatically — select and copy this link: ${url.toString()}`);
                  }
                }}
              >
                🔗 Copy link
              </button>
            </div>
            {linkMsg && (
              <div role="status" aria-live="polite" style={{ fontSize: 11, marginTop: 6, opacity: 0.85 }}>
                {linkMsg}
              </div>
            )}
          </fieldset>
        )}
      </div>

      <div className="app-statusbar">
        <span>No account needed · your unlocks stay on this device</span>
        <button
          type="button"
          className="w98-button w98-button-sm"
          onClick={() => windowManager.openApp("microstore")}
        >
          🛒 More apps
        </button>
      </div>
    </div>
  );
}
