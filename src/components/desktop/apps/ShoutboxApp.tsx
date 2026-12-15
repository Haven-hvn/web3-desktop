import { useEffect, useRef, useState } from "react";
import { shortAddress } from "../../../kernel/protocol";
import { plainErrorMessage } from "../../../lib/plainError";
import {
  CLIPPY_MESSAGE_MAX_LENGTH,
  type ClippyMessage,
  type ClippyPeer,
} from "../../../services/clippy/clippyEngine";
import { useSharedClippyEngine } from "../clippy/useSharedClippyEngine";

const PAGE_SIZE = 100;
const SHOUTBOX_DRAFT_KEY = "haven-os:shoutbox-draft:v1";

function senderLabel(msg: ClippyMessage): string {
  if (msg.role === "agent") return "📎 Clippy Agent";
  if (msg.role === "self") return "👤 You";
  return `🌐 ${msg.senderAddress ? shortAddress(msg.senderAddress) : msg.senderInboxId.slice(0, 8)}`;
}

function peerLabel(peer: ClippyPeer): string {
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
  const { state, sendMessage, retry } = useSharedClippyEngine(true);

  // Half-typed messages survive reloads/session restore (cleared on send).
  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem(SHOUTBOX_DRAFT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [newCount, setNewCount] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pinnedRef = useRef(true);
  const prevCountRef = useRef(0);

  const ready = state.status === "ready";
  const draftLength = draft.trim().length;
  const overLimit = draftLength > CLIPPY_MESSAGE_MAX_LENGTH;
  const onlineCount = state.onlineUsers.filter((peer) => peer.isOnline).length;

  useEffect(() => {
    const write = () => {
      try {
        if (!draft) localStorage.removeItem(SHOUTBOX_DRAFT_KEY);
        else localStorage.setItem(SHOUTBOX_DRAFT_KEY, draft.slice(0, 5000));
      } catch {
        // ignore quota/unavailable storage
      }
    };
    const t = window.setTimeout(write, 300);
    window.addEventListener("pagehide", write);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pagehide", write);
    };
  }, [draft]);

  const visibleMessages = state.messages.slice(-visibleCount);
  const hasOlder = state.messages.length > visibleMessages.length;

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

  const insertMention = (peer: ClippyPeer) => {
    if (peer.isSelf) return;
    setDraft((current) => {
      const prefix = current && !current.endsWith(" ") ? `${current} ` : current;
      return `${prefix}@${shortAddress(peer.address)} `;
    });
    inputRef.current?.focus();
  };

  // Older messages render ABOVE the viewport: remember the height before they
  // are added and shift scrollTop by the growth so the reader stays put.
  const anchorHeightRef = useRef<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || anchorHeightRef.current == null) return;
    el.scrollTop += el.scrollHeight - anchorHeightRef.current;
    anchorHeightRef.current = null;
  }, [visibleCount]);

  const showOlder = () => {
    pinnedRef.current = false;
    const el = scrollRef.current;
    if (el) anchorHeightRef.current = el.scrollHeight;
    setVisibleCount((count) => count + PAGE_SIZE);
  };

  return (
    <div className="app-shell">
      <div className="app-header-bar">
        <strong title={state.roomUrl}>💬 Chat {roomSlug}</strong>
        <span className="mono" style={{ fontSize: 11 }}>
          {ready
            ? (state.relayConnected ? "Connected — shared room" : "Connected — room")
            : state.statusDetail}
        </span>
        <span
          className="mono"
          style={{ fontSize: 11, marginLeft: "auto" }}
          title={state.agentAddress}
        >
          🤖 helper: {shortAddress(state.agentAddress)}
        </span>
      </div>

      <div className="app-split">
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, position: "relative" }}>
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-live="polite"
            aria-label="Chat messages"
            style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 7 }}
          >
            {hasOlder && (
              <button
                type="button"
                className="w98-button"
                onClick={showOlder}
                style={{ alignSelf: "center", fontSize: 11, padding: "2px 10px" }}
              >
                Show older messages ({state.messages.length - visibleMessages.length} more)
              </button>
            )}
            {state.status === "error" ? (
              <div className="clippy-error-box">
                <p>
                  <strong>Hmm, I couldn't connect to the chat room.</strong>
                </p>
                <p className="mono">{state.error}</p>
                <button
                  type="button"
                  className="w98-button"
                  onClick={() => void retry()}
                >
                  Retry Connection
                </button>
              </div>
            ) : !ready ? (
              <div className="clippy-welcome">
                <p>
                  <strong>{state.statusDetail}</strong>
                </p>
                <p>You can start typing below — sending unlocks once the room connects.</p>
              </div>
            ) : state.messages.length === 0 ? (
              <div className="clippy-welcome">
                <p>
                  <strong>No one here yet.</strong>
                </p>
                <p>No messages in this room yet — say hello.</p>
                <button
                  type="button"
                  className="w98-button w98-button-sm"
                  onClick={() => inputRef.current?.focus()}
                >
                  👋 Say hello
                </button>
              </div>
            ) : (
              visibleMessages.map((msg, index) => {
                const showDay =
                  index === 0 ||
                  dayLabel(msg.timestamp) !== dayLabel(visibleMessages[index - 1].timestamp);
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

          {sendError && (
            <div className="clippy-error-box" role="alert" style={{ margin: "0 8px 8px" }}>
              <p className="mono">{sendError}</p>
              <p>Your draft is preserved — fix it and resend manually.</p>
            </div>
          )}

          <form
            className="clippy-input-bar"
            onSubmit={async (e) => {
              e.preventDefault();
              const text = draft.trim();
              if (!text || sending || overLimit) return;
              if (!ready) {
                // Drafting ahead of the connection is welcome; sending early
                // says so plainly instead of silently swallowing the submit.
                setSendError(
                  `Still connecting (${state.statusDetail}) — your draft is kept. Press Send again in a moment.`,
                );
                return;
              }
              setSending(true);
              setSendError(null);
              try {
                await sendMessage(text);
                setDraft("");
              } catch (err) {
                setSendError(plainErrorMessage(err));
              } finally {
                setSending(false);
              }
            }}
          >
            <input
              ref={inputRef}
              type="text"
              className="w98-input clippy-input"
              placeholder="Message the room…"
              enterKeyHint="send"
              value={draft}
              disabled={sending}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Chat message"
            />
            <span
              className="mono"
              style={{
                fontSize: 10,
                alignSelf: "center",
                color: overLimit ? "#b91c1c" : undefined,
              }}
            >
              {draftLength}/{CLIPPY_MESSAGE_MAX_LENGTH}
            </span>
            <button
              type="submit"
              className="w98-button clippy-send-btn"
              disabled={sending || !draft.trim() || overLimit}
            >
              {sending ? "…" : "Send"}
            </button>
          </form>
        </div>

        <aside className="app-sidebar" aria-label="Room presence">
          <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
            <strong style={{ fontSize: 12 }}>People · {onlineCount} online</strong>
            <div style={{ fontSize: 11 }} title={state.roomUrl}>
              Room {roomSlug} — anyone on this desktop can read what&apos;s posted here.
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
              No moderation yet — please be kind. 🔑
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
