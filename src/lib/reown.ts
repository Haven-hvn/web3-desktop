import { QueryClient } from "@tanstack/react-query";
import { getProjectId, networks, wagmiAdapter } from "../config/wagmi";

export const queryClient = new QueryClient();

// The AppKit modal bundle (ModalController + wallet UI chunks, ~600KB) is
// created lazily on first connect instead of at module scope: previously
// the static @reown/appkit/react import put all of it in the entry preload
// graph, so every first load paid for wallet UI nobody had asked for yet.
// The wagmi adapter above stays eager (account state needs it); only the
// modal UI is deferred. Note <appkit-button> elsewhere only becomes
// functional after the first openWalletModal() call registers it — the
// explicit Connect buttons call this first, so the flow is unaffected.
let modalPromise: Promise<{ open: () => Promise<void> } | null> | null = null;

export function openWalletModal(): Promise<boolean> {
  if (!getProjectId()) return Promise.resolve(false);
  modalPromise ??= (async () => {
    try {
      const { createAppKit } = await import("@reown/appkit/react");
      return createAppKit({
        adapters: [wagmiAdapter],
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
