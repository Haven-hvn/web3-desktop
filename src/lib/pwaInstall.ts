import { useSyncExternalStore } from "react";

/**
 * PWA install prompt plumbing. Browsers fire `beforeinstallprompt` when the
 * site is installable; capturing it (and preventing the automatic mini-infobar)
 * lets the desktop offer install where it belongs — the Start menu — instead
 * of a browser popup over the boot screen. One prompt per captured event:
 * after prompting (accepted or dismissed) the affordance hides until the
 * browser fires the event again.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let listenersRegistered = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function ensureListeners(): void {
  if (listenersRegistered || typeof window === "undefined") return;
  listenersRegistered = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

// Register at module load, not first hook use: beforeinstallprompt can
// fire before any component mounts (e.g. during the boot screens), and
// browsers only fire it once — a late listener would miss it forever.
ensureListeners();

function subscribe(fn: () => void): () => void {
  ensureListeners();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function canInstallSnapshot(): boolean {
  return deferred !== null;
}

/** True while the browser is offering an install prompt for this desktop. */
export function usePwaInstallAvailable(): boolean {
  ensureListeners();
  return useSyncExternalStore(subscribe, canInstallSnapshot, () => false);
}

/** Show the browser install prompt. Resolves "accepted"/"dismissed", or
 * "unavailable" when no prompt is currently captured. Must be called from a
 * user gesture (click handler) — browsers require it. */
export async function promptPwaInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferred) return "unavailable";
  const pending = deferred;
  deferred = null;
  notify();
  try {
    await pending.prompt();
    const { outcome } = await pending.userChoice;
    return outcome;
  } catch {
    return "dismissed";
  }
}

/** True when running as an installed PWA (standalone display mode). */
export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    nav.standalone === true
  );
}
