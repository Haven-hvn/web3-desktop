# Desktop 98 — a retro desktop for shared files, music, boards and games

A Windows 98-inspired desktop in the browser. Every app reads the same shared files: browse them, play them, talk about them, share your own, or trade a coin. No account needed to look around; connect a wallet only to open locked folders you own.

## One shared shelf of files

Every app on the desktop reads the **same shared files** — pick a file in My Files and open it in music, on a board, or in a game. Some folders are open to everyone; others are locked for people who hold a chosen token, and unlock (one signature) in every window at once. Files are stored online and fetched when you open them.

<details>
<summary>Technical details (for the curious)</summary>

- **Metadata & Discovery:** Arkiv OP L3 (`0x44…0044`), defaulting to **Rabdi** (`https://rpc.rabdi.db-chain.testnet.arkiv.network`) and reconfigurable at runtime via **Settings**.
- **Access Control:** Any EVM L1/L2 token or NFT gate (Ethereum, Base, Arbitrum, Optimism, Sepolia) verified by the ICP canister (`3gzy3-kaaaa-aaaan-q6y6q-cai`).
- **Shared unlock keyring:** Sign EIP-712 `GateRequestV3` **once per gate per 30-day epoch** — unlocked keys are immediately shared across every open window on the desktop.
- **Encrypted Media Storage:** Filecoin Onchain Cloud (`piece` CommP) & IPFS (`fcid`).

</details>

## Included Desktop Apps

- **👋 How It Works (`planet`)** — Friendly welcome: pick a shared file and open it in any app that fits it.
- **💾 My Files (`explorer`)** — Every shared file in one place; locked folders you can open appear automatically, with an **Open With…** menu per file.
- **🎵 Music & Video (`haven-media`)** — Classic library & player (`haven-tunes`); locked songs open once their folder is unlocked.
- **📤 Share Files (`haven-bay`)** — Share a file to the shared shelf: open to everyone, or locked for token holders.
- **🍀 Imageboard (`fairhaven`)** — Fast scrolling board; new shared pictures and posts show up right away.
- **👽 Forums (`redhaven`)** — The same posts sorted by votes into topics, with one-click side-by-side tiling against the Imageboard.
- **🔥 Dance Game (`feetonfire`)** — Arrow-key dance game with built-in songs and shared song packs.
- **🌐 Status (`atlas`)** — Is everything online? Live checks for the file shelf, other networks, and your unlocks.
- **🛒 App Store (`microstore`)** — Every desktop app in one place, including coming-soon ideas.
- **⚙️ Settings (`settings`)** — Themes, file-shelf/network settings (advanced), unlocked folders, saved-files cache, and per-app source URLs.
- **🔑 Wallet (`wallet`)** — Connect a wallet (or peek at an address) so locked folders you own can open; one signature per folder.
- **📈 Trade (`haven-trade`)** — Retro trading desk: unlock a coin file, review the plan and costs, then launch on Bankr (Base) or trade via Uniswap. Always review before signing.

The list above is the headline set (6 native + 6 iframe apps). The full app catalog (`src/config/apps.ts`) also includes native utilities (`notepad`, `about`, `shutdown`, `install`) and link-only apps (`haven-stems`, `haven-comics`, `haven-datasets`, `haven-models`, `haven-3d`, `haven-swarms`) — 23 catalog entries in total.

## Clippy Widget & Rooms

The Clippy widget is the room quick-entry/status surface for the forthcoming native **Shoutbox** room app (S1; v1 = single configured room). The widget is already today's multi-user room client — messages posted there, including quick prompts, go to the shared room visible to everyone present; there is no private 1:1 channel. Agent messages are displayed with a generic label (Agent / Clippy Agent); this desktop makes no claim that the configured agent address corresponds to any particular external bot service. No moderation exists yet, and no public/moderated-room behaviour is claimed. Internal `clippy*` identifiers are unchanged — this naming clarification is display/documentation only.

## Shared Cache Bridge (`haven-os:v1`)

Embedded `*.pinme.dev` iframe apps (`haven-tunes`, `haven-bay`, `fairhaven`, `redhaven`, `feetonfire`, `haven-trade`) communicate with the desktop over `window.postMessage` on channel `haven-os:v1`.

Bridge hardening (Slice 2): the origin allowlist is exact-host only (same-origin plus the listed app hosts; no `*.pinme.dev` suffix matching, and localhost only in dev builds with `VITE_HAVEN_ALLOW_LOCALHOST_BRIDGE=true`). Apps must complete `hello` before any request is dispatched. Key/wallet methods (`haven_getGateKey`, `haven_unlockGate`, wallet signing/RPC forwarding) are limited to the listed app hosts after `hello`. Embedded iframes are sandboxed per app (see `AppContent.tsx`).

On `hello` → `welcome`, the host advertises `capabilities: ["arkiv-cache", "media-cache", "transfer-dialog"]` and supports:

- **Arkiv entity cache**
  - `haven_getEntities` (`{ grpPrefix?: string, gateKey?: string, refresh?: boolean }`) → returns cached `HavenEntity[]` from the OS kernel.
  - Event `entitiesChanged` → broadcast whenever the OS Arkiv index updates.
  - Event `openEntity` (`{ gateKey?, entityKey? }`) → sent when the user deep-links an entity into an already-open iframe window.
- **Shared playback / media cache (IndexedDB, 512 MiB LRU)**
  - `haven_mediaCacheGet` (`{ key: string }`) → returns `{ key, bytes: ArrayBuffer, mimeType, size, encrypted, createdAt, lastAccessedAt, meta } | null` (uses zero-copy transferable `ArrayBuffer`).
  - `haven_mediaCacheHas` (`{ key: string }`) → returns `boolean`.
  - `haven_mediaCachePut` (`{ key: string, bytes: ArrayBuffer | Uint8Array | Blob, mimeType?: string, encrypted?: boolean, meta?: Record<string, unknown> }`) → returns `{ stored, size, evictedCount, reason? }`.
  - `haven_mediaCacheDelete` (`{ key: string }`) → deletes a cached item.
  - `haven_mediaCacheStats` (`{}`) → returns `{ count, totalBytes, maxBytes }`.
- **Classic Win98 file transfer dialog**
  - `haven_reportTransfer` (`{ id, direction: "upload" | "download", label, from?, to?, loaded?, total?, status: "active" | "done" | "error" | "cancelled", detail? }`) → displays the animated flying-paper Win98 transfer window with live segmented progress bar, transfer speed, and ETA.
  - `haven_clearTransfer` (`{ id: string }`) → dismisses a transfer entry.
