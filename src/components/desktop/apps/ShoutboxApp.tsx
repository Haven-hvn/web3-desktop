import { useEffect, useRef, useState } from "react";
import { useHavenKernel } from "../../../context/HavenKernelContext";
import { shortAddress } from "../../../kernel/protocol";
import type {
  ClippyConnectionStatus,
  ClippyMessage,
  ClippyPeer,
} from "../../../services/clippy/clippyEngine";

/**
 * S1 Shoutbox shell: fixture-driven UI only.
 *
 * The shell renders against the typed local seam below. In S1 the only
 * adapter is the fixture adapter in this file, which mutates local preview
 * state and never touches the network. A later slice can implement the same
 * adapter interface over a shared engine without changing this component.
 */

/** Seam-local peer: engine peer shape plus the fixture honesty flag (F1). */
export type ShoutboxPeer = ClippyPeer & { synthetic?: boolean };

export interface ShoutboxState {
  status: ClippyConnectionStatus;
  statusDetail: string;
  error: string | null;
  roomUrl: string;
  agentAddress: string;
  relayConnected: boolean;
  messages: ClippyMessage[];
  onlineUsers: ShoutboxPeer[];
}

export interface ShoutboxAdapter {
  getState(): ShoutboxState;
  subscribe(listener: (state: ShoutboxState) => void): () => void;
  sendMessage(text: string): Promise<void>;
  retry(): void;
}

type FixtureScenario = "ready" | "empty" | "connecting" | "error";

const FIXTURE_SELF_ADDRESS = "0x1111111111111111111111111111111111111111";
const FIXTURE_USER_ADDRESS = "0x2222222222222222222222222222222222222222";
const FIXTURE_USER_ADDRESS_2 = "0x3333333333333333333333333333333333333333";
const FIXTURE_GROUP_ID = "fixture-room";

function fixturePeers(agentAddress: string, withUsers: boolean): ShoutboxPeer[] {
  const now = Date.now();
  const peers: ShoutboxPeer[] = [
    {
      inboxId: "fixture-self",
      address: FIXTURE_SELF_ADDRESS,
      lastSeen: now,
      isOnline: true,
      isSelf: true,
    },
    {
      inboxId: `bridge:${agentAddress}`,
      address: agentAddress,
      lastSeen: now,
      isOnline: true,
      isAgent: true,
      synthetic: true,
    },
  ];
  if (withUsers) {
    peers.push(
      {
        inboxId: "fixture-user-1",
        address: FIXTURE_USER_ADDRESS,
        lastSeen: now,
        isOnline: true,
      },
      {
        inboxId: "fixture-user-2",
        address: FIXTURE_USER_ADDRESS_2,
        lastSeen: now,
        isOnline: true,
      },
    );
  }
  return peers;
}

function fixtureMessages(agentAddress: string): ClippyMessage[] {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  return [
    {
      id: "fixture-msg-1",
      senderInboxId: "fixture-user-1",
      senderAddress: FIXTURE_USER_ADDRESS,
      role: "user",
      content: "Morning all — fixture message from yesterday.",
      timestamp: now - 26 * hour,
      groupId: FIXTURE_GROUP_ID,
    },
    {
      id: "fixture-msg-2",
      senderInboxId: `bridge:${agentAddress}`,
      senderAddress: agentAddress,
      role: "agent",
      content: "Fixture agent reply in the room preview.",
      timestamp: now - 2 * hour,
      groupId: FIXTURE_GROUP_ID,
    },
    {
      id: "fixture-msg-3",
      senderInboxId: "fixture-self",
      senderAddress: FIXTURE_SELF_ADDRESS,
      role: "self",
      content: "Fixture own message.",
      timestamp: now - hour,
      groupId: FIXTURE_GROUP_ID,
    },
    {
      id: "fixture-msg-4",
      senderInboxId: "fixture-user-2",
      senderAddress: FIXTURE_USER_ADDRESS_2,
      role: "user",
      content: "Another fixture message in the shared room preview.",
      timestamp: now - 5 * 60 * 1000,
      groupId: FIXTURE_GROUP_ID,
    },
  ];
}

class FixtureShoutboxAdapter implements ShoutboxAdapter {
  private state: ShoutboxState;
  private readonly listeners = new Set<(state: ShoutboxState) => void>();
  private readonly roomUrl: string;
  private readonly agentAddress: string;
  private fixtureSeq = 0;
  private retryTimer: number | null = null;

  constructor(roomUrl: string, agentAddress: string) {
    this.roomUrl = roomUrl;
    this.agentAddress = agentAddress;
    this.state = this.buildState("ready");
  }

  getState(): ShoutboxState {
    return this.state;
  }

  subscribe(listener: (state: ShoutboxState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async sendMessage(text: string): Promise<void> {
    const content = text.trim();
    if (!content || this.state.status !== "ready") return;
    this.fixtureSeq += 1;
    this.emit({
      ...this.state,
      messages: [
        ...this.state.messages,
        {
          id: `fixture-sent-${this.fixtureSeq}`,
          senderInboxId: "fixture-self",
          senderAddress: FIXTURE_SELF_ADDRESS,
          role: "self",
          content,
          timestamp: Date.now(),
          groupId: FIXTURE_GROUP_ID,
        },
      ],
    });
  }

  retry(): void {
    this.emit({
      ...this.buildState("connecting"),
      messages: this.state.messages,
    });
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.state.status === "connecting_room") {
        this.emit(this.buildState("ready"));
      }
    }, 700);
  }

  setScenario(scenario: FixtureScenario): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.emit(this.buildState(scenario));
  }

  emitFixtureMessage(): void {
    if (this.state.status !== "ready") return;
    this.fixtureSeq += 1;
    this.emit({
      ...this.state,
      messages: [
        ...this.state.messages,
        {
          id: `fixture-incoming-${this.fixtureSeq}`,
          senderInboxId: "fixture-user-1",
          senderAddress: FIXTURE_USER_ADDRESS,
          role: "user",
          content: "Fixture incoming message.",
          timestamp: Date.now(),
          groupId: FIXTURE_GROUP_ID,
        },
      ],
    });
  }

  private emit(next: ShoutboxState): void {
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
  }

  private buildState(scenario: FixtureScenario): ShoutboxState {
    const base: ShoutboxState = {
      status: "ready",
      statusDetail: "Ready (fixture preview)",
      error: null,
      roomUrl: this.roomUrl,
      agentAddress: this.agentAddress,
      relayConnected: true,
      messages: [],
      onlineUsers: [],
    };
    switch (scenario) {
      case "empty":
        return { ...base, onlineUsers: fixturePeers(this.agentAddress, false) };
      case "connecting":
        return {
          ...base,
          status: "connecting_room",
          statusDetail: "Joining multi-user XMTP room…",
          relayConnected: false,
          onlineUsers: fixturePeers(this.agentAddress, false),
        };
      case "error":
        return {
          ...base,
          status: "error",
          statusDetail: "Couldn't connect (fixture preview)",
          error: "Fixture error state — no network is used in this preview.",
          relayConnected: false,
        };
      case "ready":
      default:
        return {
          ...base,
          messages: fixtureMessages(this.agentAddress),
          onlineUsers: fixturePeers(this.agentAddress, true),
        };
    }
  }
}

function senderLabel(msg: ClippyMessage): string {
  if (msg.role === "agent") return "📎 Clippy Agent";
  if (msg.role === "self") return "👤 You";
  return `🌐 ${msg.senderAddress ? shortAddress(msg.senderAddress) : msg.senderInboxId.slice(0, 8)}`;
}

function peerLabel(peer: ShoutboxPeer): string {
  if (peer.isAgent) return peer.synthetic ? "Agent · bridge" : "🤖 Agent";
  if (peer.isSelf) return "👤 You";
  return "🌐 User";
}

function dayLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString([], {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function ShoutboxApp() {
  const { config } = useHavenKernel();
  const adapterRef = useRef<FixtureShoutboxAdapter | null>(null);
  if (adapterRef.current === null) {
    adapterRef.current = new FixtureShoutboxAdapter(
      config.clippyRoomUrl,
      config.clippyAgentAddress.toLowerCase(),
    );
  }
  const adapter = adapterRef.current;

  const [state, setState] = useState<ShoutboxState>(() => adapter.getState());
  const [draft, setDraft] = useState("");
  const [scenario, setScenario] = useState<FixtureScenario>("ready");
  const [newCount, setNewCount] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pinnedRef = useRef(true);
  const prevCountRef = useRef(0);

  useEffect(() => adapter.subscribe(setState), [adapter]);

  useEffect(() => {
    const el = scrollRef.current;
    const added = state.messages.length - prevCountRef.current;
    prevCountRef.current = state.messages.length;
    if (!el) return;
    if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (added > 0) {
      setNewCount((count) => count + added);
    }
  }, [state.messages]);

  const roomSlug = (() => {
    try {
      const segments = new URL(state.roomUrl).pathname.split("/").filter(Boolean);
      return segments.length > 0 ? `#${segments[segments.length - 1]}` : "#room";
    } catch {
      return "#room";
    }
  })();

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
    pinnedRef.current = pinned;
    if (pinned) setNewCount(0);
  };

  const jumpToBottom = () => {
    const el = scrollRef.current;
    pinnedRef.current = true;
    setNewCount(0);
    if (el) el.scrollTop = el.scrollHeight;
  };

  const insertMention = (peer: ShoutboxPeer) => {
    if (peer.isSelf) return;
    setDraft((current) => `${current}@${shortAddress(peer.address)} `);
    inputRef.current?.focus();
  };

  const chooseScenario = (next: FixtureScenario) => {
    setScenario(next);
    pinnedRef.current = true;
    setNewCount(0);
    adapter.setScenario(next);
  };

  const handleRetry = () => {
    setScenario("connecting");
    adapter.retry();
    window.setTimeout(() => setScenario("ready"), 800);
  };

  const ready = state.status === "ready";

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <strong title={state.roomUrl}>💬 Shoutbox {roomSlug}</strong>
        <span className="mono" style={{ fontSize: 11 }}>
          {ready
            ? `XMTP (${config.clippyXmtpEnv}) · ${state.relayConnected ? "Multi-User Relay" : "Direct + Agent"}`
            : state.statusDetail}
        </span>
        <span
          className="mono"
          style={{ fontSize: 11, marginLeft: "auto" }}
          title={`Standing Agent: ${state.agentAddress}`}
        >
          Agent: {shortAddress(state.agentAddress)}
        </span>
      </div>

      <div className="app-split">
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, position: "relative" }}>
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-live="polite"
            aria-label="Shoutbox messages (fixture preview)"
            style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 7 }}
          >
            {state.status === "error" ? (
              <div className="clippy-error-box">
                <p>
                  <strong>Hmm, I couldn't connect to XMTP.</strong>
                </p>
                <p className="mono">{state.error}</p>
                <p>Fixture preview: retry only replays the local fixture states.</p>
                <button type="button" className="w98-button" onClick={handleRetry}>
                  Retry Connection
                </button>
              </div>
            ) : !ready ? (
              <div className="clippy-welcome">
                <p>
                  <strong>{state.statusDetail}</strong>
                </p>
                <p>Fixture preview — no network connection is being made.</p>
              </div>
            ) : state.messages.length === 0 ? (
              <div className="clippy-welcome">
                <p>
                  <strong>No one here yet.</strong>
                </p>
                <p>
                  This room preview is empty: only you and the standing bridge
                  agent row are present. Messages typed here stay in this local
                  fixture preview.
                </p>
              </div>
            ) : (
              state.messages.map((msg, index) => {
                const showDay =
                  index === 0 ||
                  dayLabel(msg.timestamp) !== dayLabel(state.messages[index - 1].timestamp);
                return (
                  <div key={msg.id}>
                    {showDay && (
                      <div
                        className="mono"
                        style={{ textAlign: "center", fontSize: 10, color: "#64748b", padding: "2px 0" }}
                      >
                        {dayLabel(msg.timestamp)}
                      </div>
                    )}
                    <div className={`clippy-msg clippy-msg-${msg.role}`}>
                      <div className="clippy-msg-meta">
                        <span className="clippy-msg-sender">{senderLabel(msg)}</span>
                        <span className="clippy-msg-time mono">
                          {new Date(msg.timestamp).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <div className="clippy-msg-body">{msg.content}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {newCount > 0 && (
            <button
              type="button"
              className="w98-button"
              onClick={jumpToBottom}
              style={{ position: "absolute", right: 12, bottom: 12 }}
            >
              ↓ {newCount} new
            </button>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "6px 8px", borderTop: "1px solid var(--theme-border-dark)" }}>
            <span className="mono" style={{ fontSize: 10 }}>Fixture:</span>
            {(["ready", "empty", "connecting", "error"] as FixtureScenario[]).map((name) => (
              <button
                key={name}
                type="button"
                className="w98-button"
                aria-pressed={scenario === name}
                onClick={() => chooseScenario(name)}
                style={{ fontSize: 11, padding: "2px 7px", fontWeight: scenario === name ? 700 : undefined }}
              >
                {name}
              </button>
            ))}
            <button
              type="button"
              className="w98-button"
              disabled={!ready}
              onClick={() => adapter.emitFixtureMessage()}
              style={{ fontSize: 11, padding: "2px 7px" }}
            >
              Incoming message
            </button>
            <span className="mono" style={{ fontSize: 10, marginLeft: "auto" }}>
              Fixture preview — nothing is sent anywhere.
            </span>
          </div>

          <form
            className="clippy-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              const text = draft.trim();
              if (!text || !ready) return;
              void adapter.sendMessage(text);
              setDraft("");
            }}
          >
            <input
              ref={inputRef}
              type="text"
              className="w98-input clippy-input"
              placeholder={
                ready
                  ? "Ask Clippy or chat with the room… (fixture — not sent)"
                  : state.statusDetail
              }
              value={draft}
              disabled={!ready}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Shoutbox composer (fixture preview)"
            />
            <button
              type="submit"
              className="w98-button clippy-send-btn"
              disabled={!ready || !draft.trim()}
            >
              Send
            </button>
          </form>
        </div>

        <aside className="app-sidebar" aria-label="Room presence (fixture preview)">
          <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
            <strong style={{ fontSize: 12 }}>People · {state.onlineUsers.length} online</strong>
            <div className="mono" style={{ fontSize: 10, wordBreak: "break-all" }}>
              Room: {state.roomUrl}
            </div>
            {state.onlineUsers.map((peer) => (
              <button
                key={peer.inboxId}
                type="button"
                className="w98-button"
                disabled={peer.isSelf}
                onClick={() => insertMention(peer)}
                title={peer.address}
                style={{ textAlign: "left", fontSize: 11, padding: "4px 7px" }}
              >
                <span>{peerLabel(peer)}</span>{" "}
                <span className="mono">{shortAddress(peer.address)}</span>
              </button>
            ))}
            <div className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
              Click a peer to insert a mention into the composer draft.
            </div>
            <div className="mono" style={{ fontSize: 10, opacity: 0.75, borderTop: "1px dashed #d7ce8b", paddingTop: 6 }}>
              No moderation exists yet.
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
