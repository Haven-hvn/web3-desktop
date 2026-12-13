import { useCallback, useEffect, useRef, useState } from "react";
import { APP_CATALOG, type AppId } from "../../../config/apps";
import { useDesktop } from "../../../context/DesktopContext";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { probeHavenAolCanister } from "../../../kernel/aol";
import { probeArkiv } from "../../../kernel/arkiv";
import { probeEvmAndFilecoinChains, type ChainProbeResult } from "../../../kernel/evm";
import { currentEpochNow, epochSecondsRemaining } from "../../../kernel/protocol";

interface AppProbeResult {
  appId: AppId;
  state: "online" | "offline" | "unknown";
  status?: number;
}

/** Reachability of one iframe app's page. HTTP >= 400 is a definite "offline"
 * (e.g. an unpublished/lapsed app domain); a failed fetch is inconclusive —
 * the app may simply not answer CORS probes from every network. */
async function probeAppUrl(url: string): Promise<{ state: AppProbeResult["state"]; status?: number }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    void res.body?.cancel().catch(() => undefined);
    return res.status >= 400 ? { state: "offline", status: res.status } : { state: "online", status: res.status };
  } catch {
    return { state: "unknown" };
  } finally {
    window.clearTimeout(timer);
  }
}

export default function AtlasApp() {
  const { config, entities, gates, unlockedKeys } = useHavenKernel();
  const { windowManager } = useDesktop();
  const [appProbes, setAppProbes] = useState<AppProbeResult[]>([]);
  const [chains, setChains] = useState<ChainProbeResult[]>([]);
  const [arkiv, setArkiv] = useState<{
    online: boolean;
    blockNumber: number | null;
    entityCount: number | null;
    rttMs: number;
    error?: string;
  } | null>(null);
  const [aol, setAol] = useState<{
    online: boolean;
    canisterEpoch: number | null;
    rttMs: number;
    error?: string;
  } | null>(null);
  const [probing, setProbing] = useState(false);
  const [bankr, setBankr] = useState<{ state: "open" | "paused" | "gated" | "error"; detail: string } | null>(null);

  const probeSeqRef = useRef(0);
  const runProbes = useCallback(async () => {
    const seq = ++probeSeqRef.current;
    const isCurrent = () => seq === probeSeqRef.current;
    setProbing(true);
    try {
      const [arkivRes, chainRes, aolRes] = await Promise.all([
        probeArkiv(config),
        probeEvmAndFilecoinChains(),
        probeHavenAolCanister(config),
      ]);
      if (!isCurrent()) return;
      setArkiv(arkivRes);
      setChains(chainRes);
      setAol(aolRes);
      // Desktop app pages: an app whose domain stopped serving its page
      // (HTTP >= 400) is the one failure users otherwise meet as a blank or
      // cryptic window — name it here instead.
      const iframeApps = (Object.values(APP_CATALOG) as (typeof APP_CATALOG)[AppId][]).filter(
        (a) => a.render.kind === "iframe",
      );
      const probes = await Promise.all(
        iframeApps.map(async (a): Promise<AppProbeResult> => {
          const mount = (config.appMounts as Record<string, { url: string } | undefined>)[a.id]?.url;
          const url = mount || (a.render.kind === "iframe" ? a.render.url : "");
          const r = await probeAppUrl(url);
          return { appId: a.id, state: r.state, status: r.status };
        }),
      );
      if (!isCurrent()) return;
      setAppProbes(probes);
      // Bankr launch factory (Base) — powers HavenTrade 99 iframe app.
      // Minimal read-only probe (paused()/gated()); no launch SDK in desktop.
      try {
        const { createPublicClient, http } = await import("viem");
        const { base } = await import("viem/chains");
        const rpc =
          (localStorage.getItem("haven-trade99:rpc") || "").trim() ||
          (import.meta.env.VITE_BASE_RPC_URL as string | undefined) ||
          "https://mainnet.base.org";
        const pub = createPublicClient({ chain: base, transport: http(rpc) });
        const factory = "0x8cdE4Edb9A51909eef93F102f5Ce1b950769792E" as `0x${string}`;
        const abi = [
          { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
          { type: "function", name: "gated", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
        ] as const;
        const [paused, gated] = await Promise.all([
          pub.readContract({ address: factory, abi, functionName: "paused" }),
          pub.readContract({ address: factory, abi, functionName: "gated" }),
        ]);
        if (!isCurrent()) return;
        setBankr(
          paused
            ? { state: "paused", detail: "launching is paused right now" }
            : gated
              ? { state: "gated", detail: "launching is restricted right now" }
              : { state: "open", detail: "accepting new coins" },
        );
      } catch {
        if (isCurrent()) setBankr({ state: "error", detail: "couldn't check right now" });
      }
    } finally {
      if (isCurrent()) setProbing(false);
    }
  }, [config]);

  useEffect(() => {
    void runProbes();
    // Closing Status mid-probe: invalidate the in-flight run (its results
    // would land on an unmounted window, and duplicate the next open's).
    return () => {
      probeSeqRef.current += 1;
    };
  }, [runProbes]);

  const epoch = currentEpochNow();
  const daysLeft = (epochSecondsRemaining() / 86_400).toFixed(1);

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <strong>🌐 Status — is everything online?</strong>
        <button
          type="button"
          className="w98-button w98-button-sm w98-button-primary"
          style={{ marginLeft: "auto" }}
          disabled={probing}
          onClick={() => void runProbes()}
        >
          {probing ? "Checking…" : "🔄 Check again"}
        </button>
      </div>

      <div className="app-main" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: 8,
          }}
        >
          <div className="w98-panel" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Shared file shelf</div>
            <div style={{ fontSize: 16, fontWeight: "bold", marginTop: 3 }}>
              {arkiv?.online ? "🟢 Online" : arkiv ? "🔴 Offline" : "…"}
            </div>
            <div className="mono" style={{ fontSize: 10, marginTop: 3 }}>
              {arkiv?.online
                ? `${arkiv.entityCount?.toLocaleString()} files listed · latest #${arkiv.blockNumber?.toLocaleString()}`
                : arkiv ? "couldn't connect" : "Checking…"}
            </div>
          </div>

          <div className="w98-panel" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Unlock helper</div>
            <div style={{ fontSize: 16, fontWeight: "bold", marginTop: 3 }}>
              {aol?.online ? `🟢 Online` : aol ? "🟡 Unreachable" : "…"}
            </div>
            <div className="mono" style={{ fontSize: 10, marginTop: 3 }}>
              {config.havenAolCanisterId} · {aol ? `${aol.rttMs}ms` : ""}
            </div>
          </div>

          <div className="w98-panel" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Unlocks renew in</div>
            <div style={{ fontSize: 16, fontWeight: "bold", marginTop: 3 }} className="mono">
              {daysLeft} days
            </div>
            <div className="mono" style={{ fontSize: 10, marginTop: 3 }}>
              {unlockedKeys.length} folder{unlockedKeys.length === 1 ? "" : "s"} unlocked on this device
            </div>
          </div>

          <div className="w98-panel" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Coin launching (Trade app)</div>
            <div style={{ fontSize: 16, fontWeight: "bold", marginTop: 3 }}>
              {!bankr ? "…" : bankr.state === "open" ? "🟢 OPEN" : bankr.state === "paused" ? "🔴 PAUSED" : bankr.state === "gated" ? "🟡 LIMITED" : "🔴 Error"}
            </div>
            <div className="mono" style={{ fontSize: 10, marginTop: 3 }}>
              {bankr ? bankr.detail : "Checking…"} · used by the Trade app
            </div>
          </div>

          <div className="w98-panel" style={{ padding: 10 }}>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Files listed here</div>
            <div style={{ fontSize: 16, fontWeight: "bold", marginTop: 3 }} className="mono">
              {entities.length} files
            </div>
            <div className="mono" style={{ fontSize: 10, marginTop: 3 }}>
              in {gates.length} locked folder{gates.length === 1 ? "" : "s"}
            </div>
          </div>
        </div>

        <fieldset className="w98-groupbox">
          <legend>Other networks this desktop talks to</legend>
          <table className="data-table">
            <thead>
              <tr>
                <th>Network</th>
                <th>Status</th>
                <th>Latest block</th>
                <th>Reply time</th>
              </tr>
            </thead>
            <tbody>
              {chains.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong> <span className="badge mono">{c.shortName}</span>
                  </td>
                  <td>
                    {c.online ? (
                      <span className="badge badge-ok">ONLINE</span>
                    ) : (
                      <span className="badge badge-err" title={c.error}>
                        ERROR
                      </span>
                    )}
                  </td>
                  <td className="mono">
                    {c.blockNumber != null ? `#${c.blockNumber.toLocaleString()}` : "—"}
                  </td>
                  <td className="mono">{c.rttMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </fieldset>

        <fieldset className="w98-groupbox">
          <legend>Desktop apps (the windows themselves)</legend>
          <table className="data-table">
            <thead>
              <tr>
                <th>App</th>
                <th>Status</th>
                <th>Opens from</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {appProbes.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ opacity: 0.75 }}>
                    Checking each app&apos;s page…
                  </td>
                </tr>
              )}
              {appProbes.map((p) => {
                const app = APP_CATALOG[p.appId];
                const mount = (config.appMounts as Record<string, { url: string } | undefined>)[
                  p.appId
                ]?.url;
                const url = mount || (app.render.kind === "iframe" ? app.render.url : "");
                return (
                  <tr key={p.appId}>
                    <td>
                      <span aria-hidden="true">{app.glyph}</span>{" "}
                      <strong>{app.name}</strong>
                    </td>
                    <td>
                      {p.state === "online" ? (
                        <span className="badge badge-ok">ONLINE</span>
                      ) : p.state === "offline" ? (
                        <span
                          className="badge badge-err"
                          title="This app's page answered with an error — it may be offline or not published yet."
                        >
                          OFFLINE{p.status ? ` · HTTP ${p.status}` : ""}
                        </span>
                      ) : (
                        <span className="badge" title="Couldn't check this app from here — it may still open fine.">
                          Couldn&apos;t check
                        </span>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: 10 }} title={url}>
                      {(() => {
                        try {
                          return new URL(url).host;
                        } catch {
                          return url;
                        }
                      })()}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="w98-button w98-button-sm"
                        onClick={() => windowManager.openApp(p.appId)}
                        title={
                          p.state === "offline"
                            ? "Open it anyway — the window shows a plain offline message"
                            : `Open ${app.name}`
                        }
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </fieldset>
      </div>

      <div className="app-statusbar">
        <span>Checks run directly in your browser</span>
        <span>{unlockedKeys.length} folder{unlockedKeys.length === 1 ? "" : "s"} unlocked here</span>
      </div>
    </div>
  );
}
