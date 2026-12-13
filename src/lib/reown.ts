import { QueryClient } from "@tanstack/react-query";
import { getAppKitAdapter, getProjectId, swapWagmiConfig } from "../config/wagmi";

export const queryClient = new QueryClient();

// Everything wallet-UI-shaped is created lazily on first connect: the boot
// wagmi config is injected-only (see config/wagmi.ts), and both the AppKit
// adapter and the modal UI chunks load here, on demand. The adapter's wagmi
// config is swapped into the provider BEFORE the modal opens, so account
// state (useAccount in the kernel) tracks the modal's connects. Note
// <appkit-button> elsewhere only becomes functional after the first
// openWalletModal() call registers it — the explicit Connect buttons call
// this first, so the flow is unaffected.
let modalPromise: Promise<{ open: () => Promise<void> } | null> | null = null;

export function openWalletModal(): Promise<boolean> {
  if (!getProjectId()) return Promise.resolve(false);
  modalPromise ??= (async () => {
    try {
      const [{ createAppKit }, { adapter, wagmiConfig, networks }] = await Promise.all([
        import("@reown/appkit/react"),
        getAppKitAdapter(),
      ]);
      swapWagmiConfig(wagmiConfig);
      return createAppKit({
        adapters: [adapter],
        projectId: getProjectId(),
        networks,
        metadata: {
          name: "Desktop 98",
          description: "Your files, music, boards and games on one retro desktop. Connect to open locked folders you own.",
          url: typeof window !== "undefined" ? window.location.origin : "https://web3-desktop.pinme.dev/",
          icons: [`${typeof window !== "undefined" ? window.location.origin : "https://web3-desktop.pinme.dev"}/favicon.ico`],
        },
        themeMode: "dark",
        features: { analytics: false },
      }) as { open: () => Promise<void> };
    } catch {
      modalPromise = null;
      return null;
    }
  })();
  return modalPromise.then(async (modal) => {
    if (!modal) return false;
    await modal.open();
    return true;
  });
}
