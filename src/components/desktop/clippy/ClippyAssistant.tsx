import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDesktop } from "../../../context/DesktopContext";
import { shortAddress } from "../../../kernel/protocol";
import { plainErrorMessage } from "../../../lib/plainError";
import { parseAgentActions } from "../../../services/clippy/clippyActions";
import { ClippySprite, type ClippyMood } from "./ClippySprite";
import { useSharedClippyEngine } from "./useSharedClippyEngine";
import { CLIPPY_MESSAGE_MAX_LENGTH } from "../../../services/clippy/clippyEngine";

interface ClippyAssistantProps {
  visible: boolean;
  onHide: () => void;
}

const QUICK_PROMPTS = [
  "What apps are on this desktop?",
  "How do locked folders work?",
  "How do I share a file?",
];

const CLIPPY_OFFSET_STORAGE_KEY = "haven-os:clippy-offset:v1";
const CLIPPY_DRAFT_STORAGE_KEY = "haven-os:clippy-draft:v1";

/** Clamp a drag offset so the sprite always stays reachable on screen. */
function clampClippyOffset(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.min(20, Math.max(-window.innerWidth + 110, x)),
    y: Math.min(10, Math.max(-window.innerHeight + 140, y)),
  };
}

function loadClippyOffset(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(CLIPPY_OFFSET_STORAGE_KEY);
    if (!raw) return { x: 0, y: 0 };
    const p = JSON.parse(raw) as { x?: unknown; y?: unknown };
    const x = typeof p.x === "number" && Number.isFinite(p.x) ? p.x : 0;
    const y = typeof p.y === "number" && Number.isFinite(p.y) ? p.y : 0;
    return clampClippyOffset(x, y);
  } catch {
    return { x: 0, y: 0 };
  }
}

export function ClippyAssistant({ visible, onHide }: ClippyAssistantProps) {
  const { windowManager } = useDesktop();

  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [showPeers, setShowPeers] = useState(false);
  // Half-typed messages survive reloads (cleared on send).
  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem(CLIPPY_DRAFT_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    const write = () => {
      try {
        if (!draft) localStorage.removeItem(CLIPPY_DRAFT_STORAGE_KEY);
        else localStorage.setItem(CLIPPY_DRAFT_STORAGE_KEY, draft.slice(0, 5000));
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
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [offset, setOffset] = useState(() => loadClippyOffset());

  // Remember where the user parked Clippy (debounced; drags fire constantly).
  useEffect(() => {
    const write = () => {
      try {
        localStorage.setItem(CLIPPY_OFFSET_STORAGE_KEY, JSON.stringify(offset));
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
  }, [offset]);

  const {
    state: engineState,
    start: startShared,
    sendMessage: sendShared,
    retry: retryShared,
  } = useSharedClippyEngine(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef(0);
  const dragStateRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Lazy-start XMTP when the user opens the speech bubble
  useEffect(() => {
    if (bubbleOpen && engineState.status === "idle") {
      startShared();
    }
  }, [bubbleOpen, engineState.status, startShared]);

  // Track unread count when bubble is closed
  useEffect(() => {
    const count = engineState.messages.length;
    if (count > prevMsgCountRef.current) {
      if (!bubbleOpen) {
        const added = engineState.messages.slice(prevMsgCountRef.current);
        const incoming = added.filter((m) => m.role !== "self").length;
        if (incoming > 0) {
          setUnreadCount((u) => u + incoming);
        }
      }
    }
    prevMsgCountRef.current = count;
  }, [engineState.messages, bubbleOpen]);

  // Clear unread + auto-scroll when bubble opens or new messages arrive
  useEffect(() => {
    if (bubbleOpen) {
      setUnreadCount(0);
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [bubbleOpen, engineState.messages.length]);

  const handleSpritePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      dragStateRef.current = {
        dragging: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        origX: offset.x,
        origY: offset.y,
      };
      const onMove = (ev: PointerEvent) => {
        const ds = dragStateRef.current;
        if (!ds.dragging) return;
        const dx = ev.clientX - ds.startX;
        const dy = ev.clientY - ds.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
          ds.moved = true;
        }
        if (ds.moved) {
          setOffset({
            x: Math.min(20, Math.max(-window.innerWidth + 110, ds.origX + dx)),
            y: Math.min(10, Math.max(-window.innerHeight + 140, ds.origY + dy)),
          });
        }
      };
      const onUp = () => {
        dragStateRef.current.dragging = false;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [offset.x, offset.y],
  );

  // Rotating/resizing the browser can strand the sprite off-screen (the
  // drag clamp only applies while dragging); pull it back into reach.
  useEffect(() => {
    const onResize = () => {
      setOffset((o) => ({
        x: Math.min(20, Math.max(-window.innerWidth + 110, o.x)),
        y: Math.min(10, Math.max(-window.innerHeight + 140, o.y)),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const handleSpriteClick = useCallback(() => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    setBubbleOpen((open) => !open);
  }, []);

  const handleSend = useCallback(
    async (textOverride?: string) => {
      const text = (textOverride ?? draft).trim();
      if (!text || sending) return;
      if (engineState.status !== "ready") {
        // Still connecting: keep the words as a draft (quick prompts land in
        // the composer) and say plainly why nothing was sent yet.
        if (textOverride) setDraft(textOverride);
        setSendError(
          `Still connecting (${engineState.statusDetail}) — your draft is kept. Send again in a moment.`,
        );
        return;
      }
      setSending(true);
      setSendError(null);
      try {
        await sendShared(text);
        if (!textOverride) setDraft("");
      } catch (err) {
        setSendError(plainErrorMessage(err));
        if (textOverride) setDraft(textOverride);
      } finally {
        setSending(false);
      }
    },
    [draft, engineState.status, engineState.statusDetail, sending, sendShared],
  );

  const handleRetry = useCallback(() => {
    void retryShared();
  }, [retryShared]);

  const mood: ClippyMood = useMemo(() => {
    if (engineState.status === "idle") return "sleeping";
    if (engineState.status === "initializing" || engineState.status === "connecting_room" || sending) {
      return "thinking";
    }
    if (unreadCount > 0) return "alert";
    return "idle";
  }, [engineState.status, sending, unreadCount]);

  if (!visible) return null;

  const onlineCount = engineState.onlineUsers.filter((u) => u.isOnline).length;
  const draftLength = draft.trim().length;
  const overLimit = draftLength > CLIPPY_MESSAGE_MAX_LENGTH;
  const statusDot =
    engineState.status === "ready"
      ? "🟢"
      : engineState.status === "error"
        ? "🔴"
        : engineState.status === "idle"
          ? "⚪"
          : "🟡";

  return (
    <div
      className="clippy-root"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
    >
      {bubbleOpen && (
        <section
          className="clippy-bubble"
          role="dialog"
          aria-label="Clippy chat helper"
        >
          <header className="clippy-bubble-header">
            <div className="clippy-bubble-title">
              <span>{statusDot}</span>
              <strong>Clippy · Chat</strong>
            </div>
            <div className="clippy-bubble-controls">
              <button
                type="button"
                className="w98-button clippy-mini-btn"
                onClick={() => setShowPeers((v) => !v)}
                aria-label="See who's in the room"
                aria-expanded={showPeers}
                title="See who's in the room"
              >
                👥 {onlineCount}
              </button>
              <button
                type="button"
                className="w98-button clippy-mini-btn"
                onClick={() => windowManager.openApp("shoutbox")}
                title="Open the Chat room"
                aria-label="Open the Chat room"
              >
                💬
              </button>
              <button
                type="button"
                className="w98-button clippy-mini-btn"
                onClick={() => windowManager.openApp("settings")}
                aria-label="Chat settings"
                title="Chat settings"
              >
                ⚙️
              </button>
              <button
                type="button"
                className="w98-button clippy-mini-btn"
                onClick={() => setBubbleOpen(false)}
                title="Minimize speech bubble"
                aria-label="Minimize Clippy bubble"
              >
                _
              </button>
              <button
                type="button"
                className="w98-button clippy-mini-btn"
                onClick={onHide}
                title="Hide Clippy (restore from taskbar tray)"
                aria-label="Hide Clippy"
              >
                ✕
              </button>
            </div>
          </header>

          <div className="clippy-status-strip mono">
            <span title={engineState.roomUrl}>
              {engineState.status === "ready"
                ? "Connected — this room is public, anyone here can read it"
                : engineState.statusDetail}
            </span>
            <span title={engineState.agentAddress}>
              🤖 helper: {shortAddress(engineState.agentAddress)}
            </span>
          </div>

          {showPeers && (
            <div className="clippy-peers-drawer mono">
              <div className="clippy-peers-heading" title={engineState.roomUrl}>
                Who&apos;s here — this room is public
              </div>
              {engineState.onlineUsers.map((peer) => (
                <div key={peer.inboxId} className="clippy-peer-row">
                  <span>
                    {peer.isAgent
                      ? peer.synthetic
                        ? "Agent · bridge"
                        : "🤖 Agent"
                      : peer.isSelf
                        ? "👤 You"
                        : "🌐 User"}
                  </span>
                  <span>{shortAddress(peer.address)}</span>
                </div>
              ))}
              {engineState.isLeader && (
                <div className="clippy-peers-meta">
                  <span title="Sets up the room and adds newcomers — not a moderator.">
                    A helper keeps this room set up (not a moderator).
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="clippy-messages" role="log" aria-label="Chat room messages">
            {engineState.status === "error" ? (
              <div className="clippy-error-box">
                <p>
                  <strong>Hmm, I couldn't connect to the chat room.</strong>
                </p>
                <details>
                  <summary style={{ cursor: "pointer", fontSize: 11 }}>Details</summary>
                  <p className="mono">{engineState.error}</p>
                </details>
                <button
                  type="button"
                  className="w98-button"
                  onClick={handleRetry}
                >
                  Retry Connection
                </button>
              </div>
            ) : engineState.messages.length === 0 ? (
              <div className="clippy-welcome">
                <p>
                  <strong>Hi! I&apos;m Clippy 📎</strong>
                </p>
                <p>
                  This is a live room shared with everyone on this desktop — no private
                  messages yet. Ask me a question, or say hello to the room!
                </p>
                <div className="clippy-prompts">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="w98-button clippy-prompt-btn"
                      disabled={sending}
                      onClick={() => void handleSend(prompt)}
                    >
                      💬 {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              // Bubble shows the recent window; the Chat app pages deeper.
              engineState.messages.slice(-100).map((msg) => {
                const parsed =
                  msg.role === "agent"
                    ? parseAgentActions(msg.content)
                    : { cleanText: msg.content, actions: [] };

                return (
                  <div
                    key={msg.id}
                    className={`clippy-msg clippy-msg-${msg.role}`}
                  >
                    <div className="clippy-msg-meta">
                      <span className="clippy-msg-sender">
                        {msg.role === "agent"
                          ? "📎 Clippy Agent"
                          : msg.role === "self"
                            ? "👤 You"
                            : `🌐 ${msg.senderAddress ? shortAddress(msg.senderAddress) : msg.senderInboxId.slice(0, 8)}`}
                      </span>
                      <span className="clippy-msg-time mono">
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <div className="clippy-msg-body">{parsed.cleanText}</div>
                    {parsed.actions.length > 0 && (
                      <div className="clippy-action-row">
                        {parsed.actions.map((act) => (
                          <button
                            key={act.appId}
                            type="button"
                            className="w98-button clippy-action-btn"
                            onClick={() => windowManager.openApp(act.appId)}
                          >
                            <span>{act.glyph}</span>
                            <span>{act.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {sendError && (
            <div className="clippy-error-box" role="alert">
              <p className="mono">{sendError}</p>
              <p>Your draft is preserved — fix it and resend manually.</p>
            </div>
          )}

          <form
            className="clippy-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
          >
            <input
              type="text"
              className="w98-input clippy-input"
              placeholder="Ask Clippy or chat with the room…"
              value={draft}
              disabled={sending}
              onChange={(e) => setDraft(e.target.value)}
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

          <div className="clippy-bubble-tail" aria-hidden="true" />
        </section>
      )}

      <div className="clippy-sprite-row">
        {!bubbleOpen && (
          <button
            type="button"
            className="clippy-teaser"
            onClick={() => setBubbleOpen(true)}
          >
            {unreadCount > 0
              ? `${unreadCount} new message${unreadCount > 1 ? "s" : ""} in the room!`
              : "Need help? Ask Clippy!"}
          </button>
        )}
        <ClippySprite
          mood={mood}
          unreadCount={unreadCount}
          expanded={bubbleOpen}
          onClick={handleSpriteClick}
          onPointerDown={handleSpritePointerDown}
        />
      </div>
    </div>
  );
}
