export type AppCategory =
  | "System"
  | "Your Files"
  | "Boards & Chat"
  | "Music, Video & Games"
  | "Money"
  | "Tools"
  | "More Ideas";

export type AppRenderKind =
  | { kind: "native" }
  | { kind: "iframe"; url: string }
  | { kind: "link"; url: string };

export interface AppDefinition {
  id: AppId;
  name: string;
  glyph: string;
  category: AppCategory;
  render: AppRenderKind;
  description: string;
  /** File types / groups this app can open (internal matching + App Store search). */
  handles?: string[];
  status?: "built" | "proposed";
  width: number;
  height: number;
  isExe?: boolean;
  installed: boolean;
  pinned?: boolean;
  windowTitle?: string;
}

export type AppId =
  | "explorer"
  | "haven-media"
  | "haven-bay"
  | "fairhaven"
  | "redhaven"
  | "shoutbox"
  | "feetonfire"
  | "planet"
  | "atlas"
  | "microstore"
  | "settings"
  | "wallet"
  | "haven-trade"
  | "about"
  | "notepad"
  | "shutdown"
  | "install"
  // Proposed community apps (shown in App Store as "Coming soon")
  | "haven-stems"
  | "haven-comics"
  | "haven-datasets"
  | "haven-models"
  | "haven-3d"
  | "haven-swarms";

export const APP_CATALOG: Record<AppId, AppDefinition> = {
  explorer: {
    id: "explorer",
    name: "My Files",
    glyph: "💾",
    category: "Your Files",
    render: { kind: "native" },
    description: "All the shared files in one place. Folders you own a token for show up here automatically — open any file in music, boards, or games.",
    handles: ["haven.*", "all CIDs"],
    status: "built",
    width: 840,
    height: 540,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "My Files",
  },
  "haven-media": {
    id: "haven-media",
    name: "Music & Video",
    glyph: "🎵",
    category: "Music, Video & Games",
    render: { kind: "iframe", url: "https://haven-tunes.pinme.dev/" },
    description: "Your music and video library. Just press play — locked songs open by themselves once you've unlocked their folder.",
    handles: ["haven.video.full", "haven.video.drip.*", "haven.audio.full", "haven.image.full"],
    status: "built",
    width: 900,
    height: 580,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Music & Video",
  },
  "haven-bay": {
    id: "haven-bay",
    name: "Share Files",
    glyph: "📤",
    category: "Your Files",
    render: { kind: "iframe", url: "https://haven-bay.pinme.dev/" },
    description: "Share a file with everyone, or keep it locked for people who hold a token you choose. Pick a file, choose who can open it, done.",
    handles: ["haven.*", "upload", "seed", "all CIDs"],
    status: "built",
    width: 900,
    height: 580,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Share Files",
  },
  fairhaven: {
    id: "fairhaven",
    name: "Imageboard",
    glyph: "🍀",
    category: "Boards & Chat",
    render: { kind: "iframe", url: "https://fairhaven.pinme.dev/" },
    description: "A fast scrolling board. New shared pictures and posts show up here right away.",
    handles: ["haven.board.*", "haven.*.full"],
    status: "built",
    width: 820,
    height: 560,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Imageboard",
  },
  redhaven: {
    id: "redhaven",
    name: "Forums",
    glyph: "👽",
    category: "Boards & Chat",
    render: { kind: "iframe", url: "https://redhaven.pinme.dev/" },
    description: "The same posts, sorted by votes into topics you can subscribe to. Great for catching up on what's popular.",
    handles: ["haven.board.*", "haven.*.full"],
    status: "built",
    width: 860,
    height: 560,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Forums",
  },
  shoutbox: {
    id: "shoutbox",
    name: "Chat",
    glyph: "💬",
    category: "Boards & Chat",
    render: { kind: "native" },
    description: "A live room where everyone on this desktop can say hello. Anyone here can read what's posted — no private messages yet.",
    status: "built",
    width: 860,
    height: 560,
    isExe: true,
    installed: true,
    windowTitle: "Chat",
  },
  feetonfire: {
    id: "feetonfire",
    name: "Dance Game",
    glyph: "🔥",
    category: "Music, Video & Games",
    render: { kind: "iframe", url: "https://feetonfire.pinme.dev/" },
    description: "The classic arrow-key dance game. Play built-in songs or add a song pack you downloaded.",
    handles: ["haven.file.full (x.dance)", "SM/SSC ZIP packs"],
    status: "built",
    width: 860,
    height: 580,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Dance Game",
  },
  planet: {
    id: "planet",
    name: "How It Works",
    glyph: "👋",
    category: "Your Files",
    render: { kind: "native" },
    description: "New here? One shared shelf of files feeds every app on this desktop. See what's online and open the same file anywhere.",
    handles: ["Protocol Topology"],
    status: "built",
    width: 860,
    height: 560,
    installed: true,
    pinned: true,
    windowTitle: "How It Works",
  },
  atlas: {
    id: "atlas",
    name: "Status",
    glyph: "🌐",
    category: "Tools",
    render: { kind: "native" },
    description: "Is everything online? Check the file shelf, your unlocked folders, and the other networks this desktop talks to.",
    status: "built",
    width: 740,
    height: 500,
    installed: true,
    windowTitle: "Status",
  },
  microstore: {
    id: "microstore",
    name: "App Store",
    glyph: "🛒",
    category: "Tools",
    render: { kind: "native" },
    description: "Every app for this desktop in one place. Install the ones you want on your desktop; coming-soon ideas are listed too.",
    status: "built",
    width: 820,
    height: 540,
    isExe: true,
    installed: true,
  },
  settings: {
    id: "settings",
    name: "Settings",
    glyph: "⚙️",
    category: "Tools",
    render: { kind: "native" },
    description: "Desktop colors, which file shelf to use, your unlocked folders, and where each app loads from. Most people never need to touch this.",
    status: "built",
    width: 720,
    height: 520,
    installed: true,
    pinned: true,
    windowTitle: "Settings",
  },
  wallet: {
    id: "wallet",
    name: "Wallet",
    glyph: "🔑",
    category: "Your Files",
    render: { kind: "native" },
    description: "Connect a wallet (or just peek at an address) so locked folders you own can open. You only sign once per folder.",
    status: "built",
    width: 640,
    height: 480,
    installed: true,
    windowTitle: "Wallet",
  },
  "haven-trade": {
    id: "haven-trade",
    name: "Trade",
    glyph: "📈",
    category: "Money",
    render: { kind: "iframe", url: "https://haven-trade.pinme.dev/" },
    description: "A trading desk in old-school style: create a coin from a saved file, or buy and sell one. Always review the summary before you sign.",
    handles: ["haven.* mint files", "bankr launches", "Uniswap v4 pools"],
    status: "built",
    width: 900,
    height: 620,
    isExe: true,
    installed: true,
    pinned: true,
    windowTitle: "Trade",
  },
  notepad: {
    id: "notepad",
    name: "Notepad",
    glyph: "📝",
    category: "Tools",
    render: { kind: "native" },
    description: "A scratch pad that saves on this device while you type.",
    status: "built",
    width: 520,
    height: 380,
    installed: false,
  },
  about: {
    id: "about",
    name: "About",
    glyph: "🏛️",
    category: "System",
    render: { kind: "native" },
    description: "What this desktop is and how the pieces fit together, in plain words.",
    status: "built",
    width: 660,
    height: 480,
    installed: true,
  },
  shutdown: {
    id: "shutdown",
    name: "Shut Down",
    glyph: "🔌",
    category: "System",
    render: { kind: "native" },
    description: "Shut down, restart, or visit the old DOS screen.",
    width: 440,
    height: 250,
    installed: true,
  },
  install: {
    id: "install",
    name: "Install App",
    glyph: "💿",
    category: "System",
    render: { kind: "native" },
    description: "Put an app on your desktop.",
    width: 420,
    height: 230,
    installed: false,
  },
  // Coming-soon ideas (listed in the App Store; not on the Start menu)
  "haven-stems": {
    id: "haven-stems",
    name: "Song Stems & Tabs",
    glyph: "🎸",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/haven-clients-experimental" },
    description: "Coming soon: split a song into its parts, mix them yourself, and view guitar tabs.",
    handles: ["audio/*", "psarc", "gp5"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
  "haven-comics": {
    id: "haven-comics",
    name: "Books & Comics",
    glyph: "📚",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/docs" },
    description: "Coming soon: a reader for books and comic files shared on the shelf.",
    handles: ["application/pdf", "epub", "cbz"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
  "haven-datasets": {
    id: "haven-datasets",
    name: "Spreadsheet Viewer",
    glyph: "📊",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/docs" },
    description: "Coming soon: open shared spreadsheets and data files right in the browser.",
    handles: ["csv", "parquet", "jsonl", "arrow"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
  "haven-models": {
    id: "haven-models",
    name: "AI Models",
    glyph: "🧠",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/haven-clients-experimental" },
    description: "Coming soon: run a shared AI model locally in your browser.",
    handles: ["safetensors", "gguf", "onnx", "wasm"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
  "haven-3d": {
    id: "haven-3d",
    name: "3D Viewer",
    glyph: "🧊",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/haven-clients-experimental" },
    description: "Coming soon: view shared 3D models and game add-ons.",
    handles: ["gltf", "glb", "pak", "psarc"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
  "haven-swarms": {
    id: "haven-swarms",
    name: "Helper Bots",
    glyph: "🤖",
    category: "More Ideas",
    render: { kind: "link", url: "https://github.com/Haven-hvn/deepseek-harness-web3-agent-stack" },
    description: "Coming soon: little helper programs that post and vote alongside everyone else.",
    handles: ["haven.board.*", "dsh-plugins"],
    status: "proposed",
    width: 600,
    height: 420,
    installed: false,
  },
};

export const START_MENU_CATEGORIES: AppCategory[] = [
  "Your Files",
  "Boards & Chat",
  "Music, Video & Games",
  "Money",
  "Tools",
];
