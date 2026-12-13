import { useCallback, useEffect, useRef, useState } from "react";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { probeHavenAolCanister } from "../../../kernel/aol";
import { probeArkiv } from "../../../kernel/arkiv";
import { probeEvmAndFilecoinChains, type ChainProbeResult } from "../../../kernel/evm";
import { currentEpochNow, epochSecondsRemaining } from "../../../kernel/protocol";

export default function AtlasApp() {
  const { config, entities, gates, unlockedKeys } = useHavenKernel();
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
      </div>

      <div className="app-statusbar">
        <span>Checks run directly in your browser</span>
        <span>{unlockedKeys.length} folder{unlockedKeys.length === 1 ? "" : "s"} unlocked here</span>
      </div>
    </div>
  );
}
