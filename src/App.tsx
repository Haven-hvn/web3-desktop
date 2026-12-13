import { useEffect, useState } from "react";
import { WagmiProvider, type Config } from "wagmi";
import { QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { DesktopPage } from "./components/desktop/DesktopPage";
import { DesktopProvider } from "./context/DesktopContext";
import { HavenKernelProvider } from "./context/HavenKernelContext";
import { ThemeProvider } from "./context/ThemeProvider";
import { initialWagmiConfig, registerWagmiConfigSwap } from "./config/wagmi";
import { queryClient } from "./lib/reown";

export function App() {
  // Boots on the plain injected-only wagmi config; the first Connect click
  // lazily swaps in the AppKit adapter's config (see config/wagmi.ts).
  const [wagmiConfig, setWagmiConfig] = useState<Config>(initialWagmiConfig);
  useEffect(() => {
    registerWagmiConfigSwap(setWagmiConfig);
    return () => registerWagmiConfigSwap(null);
  }, []);

  return (
    <ErrorBoundary scope="Desktop 98" fullScreen>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <HavenKernelProvider>
              <DesktopProvider>
                <DesktopPage />
              </DesktopProvider>
            </HavenKernelProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </WagmiProvider>
    </ErrorBoundary>
  );
}
