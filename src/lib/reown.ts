import { createAppKit } from "@reown/appkit/react";
import { QueryClient } from "@tanstack/react-query";
import { getProjectId, networks, wagmiAdapter } from "../config/wagmi";

export const queryClient = new QueryClient();

export const modal = getProjectId()
  ? createAppKit({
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
    })
  : null;
