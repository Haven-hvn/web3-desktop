import { createConfig, http, type Config } from "wagmi";
import { injected } from "@wagmi/connectors";
import { arbitrum, base, mainnet, optimism, sepolia } from "viem/chains";
import type { WagmiAdapter } from "@reown/appkit-adapter-wagmi";

// Get projectId from https://dashboard.reown.com (WalletConnect Cloud).
// Vite exposes it as VITE_WALLETCONNECT_PROJECT_ID; the Haven OS config
// (localStorage / ControlPanel) can override it. Empty means QR/modal off.
export function getProjectId(): string {
  const envId = (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined) || "";
  const cfgId = (() => {
    try {
      const raw = localStorage.getItem("haven-os:config:v1");
      return raw ? (JSON.parse(raw).walletConnectProjectId as string | undefined) || "" : "";
    } catch {
      return "";
    }
  })();
  return cfgId || envId;
}

if (!getProjectId()) {
  console.warn("VITE_WALLETCONNECT_PROJECT_ID is not defined. WalletConnect QR will not work (injected wallets still work).");
}

export const chains = [mainnet, sepolia, base, optimism, arbitrum] as const;

// The boot wagmi config is deliberately plain (injected connector only):
// statically constructing the Reown WagmiAdapter here pulled the whole
// AppKit core (~1MB: SIWX, modal controllers, WalletConnect) into the
// entry preload graph, so every first load paid for wallet UI nobody had
// asked for. The adapter (and its config) is created lazily on the first
// Connect click and swapped into the provider via swapWagmiConfig below.
export const injectedConnector = injected();

export const initialWagmiConfig: Config = createConfig({
  chains,
  connectors: [injectedConnector],
  transports: {
    [mainnet.id]: http(),
    [sepolia.id]: http(),
    [base.id]: http(),
    [optimism.id]: http(),
    [arbitrum.id]: http(),
  },
});

// WagmiProvider keeps the config in context; swapping the prop re-points
// every hook (and Hydrate re-runs reconnect against the new config, which
// is how a returning WalletConnect session resumes after the swap).
let swapListener: ((config: Config) => void) | null = null;

export function registerWagmiConfigSwap(fn: ((config: Config) => void) | null): void {
  swapListener = fn;
}

export function swapWagmiConfig(config: Config): void {
  swapListener?.(config);
}

type AdapterNetwork = ConstructorParameters<typeof WagmiAdapter>[0]["networks"][number];
type AppKitNetworks = [AdapterNetwork, ...AdapterNetwork[]];

interface AppKitAdapter {
  adapter: WagmiAdapter;
  wagmiConfig: Config;
  networks: AppKitNetworks;
}

let adapterPromise: Promise<AppKitAdapter> | null = null;

/** Lazily create (once) the Reown WagmiAdapter + AppKit networks. */
export function getAppKitAdapter(): Promise<AppKitAdapter> {
  adapterPromise ??= (async () => {
    const [{ WagmiAdapter }, nets] = await Promise.all([
      import("@reown/appkit-adapter-wagmi"),
      import("@reown/appkit/networks"),
    ]);
    const networks = [nets.mainnet, nets.sepolia, nets.base, nets.optimism, nets.arbitrum];
    const adapter = new WagmiAdapter({
      ssr: false,
      projectId: getProjectId(),
      // AppKitNetwork[] — the adapter's own network objects, not viem chains.
      networks: networks as unknown as AppKitNetworks,
    });
    return {
      adapter,
      wagmiConfig: adapter.wagmiConfig as unknown as Config,
      networks: networks as unknown as AppKitNetworks,
    };
  })().catch((err) => {
    adapterPromise = null;
    throw err;
  });
  return adapterPromise;
}
