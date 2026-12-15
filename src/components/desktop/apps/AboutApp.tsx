import { useHavenKernel } from "../../../context/HavenKernelContext";

export default function AboutApp() {
  const { config, entities, gates, arkivProbe, unlockedKeys } = useHavenKernel();
  return (
    <div className="app-shell">
      <div className="app-main" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 40 }}>🏛️</span>
          <div>
            <h2 style={{ margin: 0 }}>About Desktop 98</h2>
            <div style={{ fontSize: 12, opacity: 0.8 }}>
              One desktop, many familiar apps — all opening the same shared files.
            </div>
          </div>
        </div>

        <fieldset className="w98-groupbox">
          <legend>How it works</legend>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Everything here — music &amp; video, the boards, games, chat and file sharing — reads
            the <strong>same shared shelf of files</strong>. Open a song in the player and the same
            post shows up on the boards. There&apos;s no account to create and nothing to install.
          </p>
          <ul style={{ margin: "6px 0 0 18px", padding: 0, lineHeight: 1.55 }}>
            <li>
              <strong>Open files just open.</strong> Most of the shelf is free for anyone to read,
              watch and play.
            </li>
            <li>
              <strong>Locked folders need a token.</strong> If you hold the token a folder asks
              for, connect your wallet and unlock that folder <strong>once</strong> — it stays
              unlocked in every window here.
            </li>
            <li>
              <strong>Sharing is one step.</strong> In <em>Share Files</em> you pick a file and
              choose: open to everyone, or locked for token holders.
            </li>
            <li>
              <strong>Your keys stay yours.</strong> Unlocking happens between your wallet and a
              small helper service; the unlocked key is then shared with the app windows open
              here and kept on this device, so it stays unlocked across your visits until
              you disconnect or forget it.
            </li>
          </ul>
        </fieldset>

        <fieldset className="w98-groupbox">
          <legend>Right now</legend>
          <div style={{ fontSize: 12, lineHeight: 1.6 }}>
            <div>
              {arkivProbe?.online
                ? `● Files online (${entities.length} listed right now)`
                : "○ Still connecting to the files…"}
            </div>
            <div>
              {gates.length} locked folders · {unlockedKeys.length} unlocked by you on this device
            </div>
            <div style={{ opacity: 0.75, fontSize: 11 }}>
              Browsing as a guest is fine — connect your wallet in the Wallet app whenever a
              locked folder you own shows up.
            </div>
            <div style={{ opacity: 0.75, fontSize: 11, marginTop: 4 }}>
              Keyboard: Tab through icons and buttons, arrow keys walk the desktop
              icons, Enter/Space opens, Esc closes the
              Start menu and dialogs, double-click a title bar to maximize, <code>/</code> jumps to
              search in My Files, App Store, Share Files, Music &amp; Video and Trade, Space
              plays/pauses in Music &amp; Video, the Meta/Windows
              key opens Start, Win+M minimizes everything, Win+D shows the desktop
              (press again to bring your windows back), Alt+F4 closes the active window,
              and <code>?</code> opens this page.
            </div>
          </div>
        </fieldset>

        <details>
          <summary style={{ cursor: "pointer", fontSize: 12 }}>Details for techy folks</summary>
          <div className="mono" style={{ fontSize: 11, lineHeight: 1.6, marginTop: 6 }}>
            <div>File shelf network: {config.arkivNetworkName} ({config.arkivRpcUrl})</div>
            <div>
              Shelf status:{" "}
              {arkivProbe?.online
                ? `online — block #${arkivProbe.blockNumber?.toLocaleString()}, ${arkivProbe.entityCount?.toLocaleString()} records`
                : "couldn't connect"}
            </div>
            <div>Unlock helper: {config.havenAolCanisterId}</div>
            <div>App windows here share one wallet sign-in and the same unlocked folders.</div>
          </div>
        </details>
      </div>
    </div>
  );
}
