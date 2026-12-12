# Haven OS 98 — Web3 Apps Over Data Desktop

A Windows 98-inspired Web3 Desktop aggregating the Haven application-layer (L7) ecosystem into a single zero-backend operating environment.

## Apps Over Data

Every app on the desktop reads the **same public on-chain data** through one shared **Haven OS Kernel**:

- **Metadata & Discovery:** Arkiv OP L3 (`0x44…0044`), defaulting to **Rabdi** (`https://rpc.rabdi.db-chain.testnet.arkiv.network`) and reconfigurable at runtime via **Control Panel**.
- **Access Control:** Any EVM L1/L2 token or NFT gate (Ethereum, Base, Arbitrum, Optimism, Sepolia) verified by the **Haven-AOL ICP canister** (`3gzy3-kaaaa-aaaan-q6y6q-cai`).
- **Shared OS VetKD Keyring:** Sign EIP-712 `GateRequestV3` **once per gate per 30-day epoch** — unlocked keys are immediately shared across every open window on the desktop.
- **Encrypted Media Storage:** Filecoin Onchain Cloud (`piece` CommP) & IPFS (`fcid`).

## Included Desktop Apps

- **🪐 Apps Over Data Visualizer (`planet`)** — Interactive topology connecting the 4 public networks → live Arkiv entities → all compatible desktop apps.
- **💾 Gate Explorer (`explorer`)** — "My Computer" where Token Gates are Drives, Arkiv Entities are Files, and every record has an **Open With…** menu.
- **🎵 Haven Tunes 2000 (`haven-media`)** — Classic library & player (`haven-tunes`) with Gate Playlists and local VetKD decryption.
- **🏴‍☠️ The Haven Bay (`haven-bay`)** — Decentralized uploader & publisher for Arkiv + Filecoin/IPFS + VetKD encrypted drops.
- **🍀 Fairhaven (`fairhaven`)** — 4chan-style ephemeral gated imageboard surfacing both `haven.board.thread` and `haven.*.full` media drops.
- **👽 Redhaven (`redhaven`)** — Old-Reddit ranked client reading the exact same Arkiv entities as Fairhaven, with persistent voting and one-click side-by-side tiling.
- **🔥 FeetOnFire (`feetonfire`)** — StepMania / DDR social pack browser (`haven.file.full` `x.dance`) and embedded rhythm game frame.
- **🌐 Haven Atlas (`atlas`)** — Live browser probes for Arkiv Rabdi, EVM L2s, Filecoin FEVM, and ICP VetKD epoch clock.
- **🛒 Microstore (`microstore`)** — Curated `awesome-haven` catalog of built & proposed UIs around the same Filecoin CIDs.
- **⚙️ Control Panel (`settings`)** — Live network presets (`Rabdi` / `localhost` / custom RPC), ICP canister & gateway settings, OS VetKD Keyring & shared cache manager, Embedded App Mount URLs, and Themes.
- **🔑 Wallet & Keys (`wallet`)** — EIP-6963 / injected EVM wallet connection, Watch-Only address gate balance checks, and VetKD epoch unlocks.
- **📈 HavenTrade 99 (`haven-trade`)** — E*Trade-1999 terminal: FEE-decrypt a gated Arkiv mint file (or paste/drop a manifest), launch the coin on Bankr v4 via `@bankr/launch-sdk` from your own wallet (Base mainnet), and trade it on Uniswap v4 via `@zahastudio/uniswap-sdk` (Universal Router, Permit2 approvals, native-ETH buys). Ticker board from the Bankr index, plan+simulate before signing, register-your-own-launchpad helper, portfolio with fee-bucket claims.

The list above is the headline set (6 native + 5 iframe apps). The full app catalog (`src/config/apps.ts`) also includes native utilities (`notepad`, `about`, `shutdown`, `install`) and link-only apps (`haven-stems`, `haven-comics`, `haven-datasets`, `haven-models`, `haven-3d`, `haven-swarms`) — 22 catalog entries in total.

## Clippy Widget & Rooms

The Clippy widget is the room quick-entry/status surface for the forthcoming native **Shoutbox** room app (S1; v1 = single configured room). The widget is already today's multi-user room client — messages posted there, including quick prompts, go to the shared room visible to everyone present; there is no private 1:1 channel. Agent messages are displayed with a generic label (Agent / Clippy Agent); this desktop makes no claim that the configured agent address corresponds to any particular external bot service. No moderation exists yet, and no public/moderated-room behaviour is claimed. Internal `clippy*` identifiers are unchanged — this naming clarification is display/documentation only.

## Shared Cache Bridge (`haven-os:v1`)

Embedded `*.pinme.dev` iframe apps (`haven-tunes`, `haven-bay`, `fairhaven`, `redhaven`, `feetonfire`) communicate with the desktop over `window.postMessage` on channel `haven-os:v1`.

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
