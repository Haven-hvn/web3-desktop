import { useCallback, useEffect, useRef, useState } from "react";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import {
  ClippyEngine,
  type ClippyEngineState,
} from "../../../services/clippy/clippyEngine";

/**
 * Single shared clippy engine, owned above both the widget and the Shoutbox
 * app (R5). Both surfaces consume this hook; neither constructs an engine.
 *
 * Lifecycle:
 * - The engine object is created on first consumer mount (subscribe), but
 *   start() is lazy: it runs only when a surface reports itself open
 *   (widget bubble open, or Shoutbox window mounted with autoStart).
 * - Config change (room/agent/env/relays) destroys and recreates the shared
 *   engine exactly once; all subscribed surfaces receive the fresh state.
 * - When the last consumer unmounts, the engine is destroyed.
 * - retry() is a single guarded restart: concurrent calls collapse to one.
 */

export interface SharedClippyHandle {
  state: ClippyEngineState;
  start: () => void;
  sendMessage: (text: string) => Promise<void>;
  retry: () => Promise<void>;
}

interface SharedClippyConfig {
  xmtpEnv: "production" | "dev";
  roomUrl: string;
  agentAddress: string;
  gunRelays: string;
}

type SharedListener = (state: ClippyEngineState) => void;

const store: {
  engine: ClippyEngine | null;
  configKey: string | null;
  listeners: Set<SharedListener>;
  refCount: number;
  engineUnsubscribe: (() => void) | null;
  restartPromise: Promise<void> | null;
} = {
  engine: null,
  configKey: null,
  listeners: new Set<SharedListener>(),
  refCount: 0,
  engineUnsubscribe: null,
  restartPromise: null,
};

function configKeyOf(config: SharedClippyConfig): string {
  return [config.xmtpEnv, config.roomUrl, config.agentAddress, config.gunRelays].join("\n");
}

function broadcast(state: ClippyEngineState): void {
  store.listeners.forEach((listener) => listener(state));
}

/** The single engine construction site for the whole desktop. */
function createSharedEngine(config: SharedClippyConfig): ClippyEngine {
  const engine = new ClippyEngine({
    xmtpEnv: config.xmtpEnv,
    roomUrl: config.roomUrl,
    agentAddress: config.agentAddress,
    gunRelays: config.gunRelays,
  });
  store.engine = engine;
  store.configKey = configKeyOf(config);
  store.engineUnsubscribe = engine.subscribe(broadcast);
  return engine;
}

function destroySharedEngine(): void {
  store.engineUnsubscribe?.();
  store.engineUnsubscribe = null;
  store.engine?.destroy();
  store.engine = null;
  store.configKey = null;
}

function ensureSharedEngine(config: SharedClippyConfig): ClippyEngine {
  if (store.engine && store.configKey === configKeyOf(config)) {
    return store.engine;
  }
  destroySharedEngine();
  return createSharedEngine(config);
}

async function restartSharedEngine(config: SharedClippyConfig): Promise<void> {
  if (store.restartPromise) return store.restartPromise;
  store.restartPromise = (async () => {
    destroySharedEngine();
    const engine = createSharedEngine(config);
    broadcast(engine.getState());
    await engine.start();
  })();
  try {
    await store.restartPromise;
  } finally {
    store.restartPromise = null;
  }
}

export function useSharedClippyEngine(autoStart: boolean): SharedClippyHandle {
  const { config } = useHavenKernel();
  const sharedConfig: SharedClippyConfig = {
    xmtpEnv: config.clippyXmtpEnv,
    roomUrl: config.clippyRoomUrl,
    agentAddress: config.clippyAgentAddress,
    gunRelays: config.clippyGunRelays,
  };
  const configRef = useRef(sharedConfig);
  configRef.current = sharedConfig;
  const key = configKeyOf(sharedConfig);
  const autoStartRef = useRef(autoStart);
  autoStartRef.current = autoStart;

  const [state, setState] = useState<ClippyEngineState>(() =>
    ensureSharedEngine(sharedConfig).getState(),
  );

  useEffect(() => {
    const engine = ensureSharedEngine(configRef.current);
    store.refCount += 1;
    const listener: SharedListener = (next) => setState(next);
    store.listeners.add(listener);
    listener(engine.getState());
    if (autoStartRef.current) void engine.start();
    return () => {
      store.listeners.delete(listener);
      store.refCount -= 1;
      if (store.refCount <= 0) {
        store.refCount = 0;
        destroySharedEngine();
      }
    };
  }, []);

  useEffect(() => {
    if (store.configKey === key) return;
    destroySharedEngine();
    const engine = createSharedEngine(configRef.current);
    broadcast(engine.getState());
    if (autoStartRef.current) void engine.start();
  }, [key]);

  const start = useCallback(() => {
    const engine = ensureSharedEngine(configRef.current);
    if (engine.getState().status === "idle") void engine.start();
  }, []);

  const sendMessage = useCallback(async (text: string) => {
    const engine = ensureSharedEngine(configRef.current);
    await engine.sendMessage(text);
  }, []);

  const retry = useCallback(() => restartSharedEngine(configRef.current), []);

  return { state, start, sendMessage, retry };
}
