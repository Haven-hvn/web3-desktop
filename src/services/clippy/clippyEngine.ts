import { toBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type {
  Client,
  DeviceSyncOptions,
  Group,
  NetworkOptions,
  OtherOptions,
  Signer,
  StorageOptions,
} from "@xmtp/browser-sdk";

export const DEFAULT_CLIPPY_AGENT_ADDRESS = "0x90779a7582aafb91b9ad78e9f3a3cba88ed44042";
export const DEFAULT_CLIPPY_ROOM_URL = "https://shoutbox.pinme.dev/default";
const GUN_NAMESPACE = "shoutbox-v1";
const EPHEMERAL_KEY_STORAGE = "haven-clippy:ephemeral-private-key";
const HEARTBEAT_INTERVAL_MS = 10_000;
const PRESENCE_STALE_MS = 35_000;
const SLIDING_WINDOW_MINUTES = 60;
const JOIN_POLL_INTERVAL_MS = 2_000;
const JOIN_POLL_MAX_MS = 20_000;
const POST_MEMBER_SETTLE_BUFFER_MS = 900;
const READY_AFTER_STREAM_START_MS = 1_400;
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const ETH_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * Reuse a single XMTP Client per (env, address) across ClippyEngine restarts.
 * Creating a second Client for the same ephemeral account in the same origin
 * fails with OPFS `NoModificationAllowedError` (`createSyncAccessHandle`)
 * because the first worker still holds the SQLite file handle.
 */
const sharedXmtpClients = new Map<string, Promise<Client>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export type ClippyConnectionStatus =
  | "idle"
  | "initializing"
  | "connecting_room"
  | "ready"
  | "error";

/** Post-trim length cap for the shared send path (D5). Over-cap sends fail. */
export const CLIPPY_MESSAGE_MAX_LENGTH = 500;

/**
 * Retention caps for a long-lived desktop tab: the room history load and
 * the live stream otherwise accumulate messages (and seen ids) forever.
 * Only the most recent window is kept; surfaces already page/slice from it.
 */
const MAX_RETAINED_MESSAGES = 500;
const MAX_SEEN_IDS = 5000;

export interface ClippyPeer {
  inboxId: string;
  address: string;
  lastSeen: number;
  isOnline: boolean;
  isAgent?: boolean;
  isSelf?: boolean;
  /** True only for the locally synthesised standing bridge agent row. */
  synthetic?: boolean;
}

export interface ClippyMessage {
  id: string;
  senderInboxId: string;
  senderAddress: string;
  role: "agent" | "self" | "user";
  content: string;
  timestamp: number;
  groupId: string;
}

export interface ClippyEngineState {
  status: ClippyConnectionStatus;
  statusDetail: string;
  error: string | null;
  myAddress: string | null;
  myInboxId: string | null;
  agentAddress: string;
  roomUrl: string;
  groupId: string | null;
  isLeader: boolean;
  relayConnected: boolean;
  onlineUsers: ClippyPeer[];
  messages: ClippyMessage[];
}

export interface ClippyEngineOptions {
  xmtpEnv: "production" | "dev";
  roomUrl: string;
  agentAddress: string;
  gunRelays: string;
}

interface GroupWindowRecord {
  groupId: string;
  epoch: number;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  windowMinutes: number;
}

interface GunPresenceRecord {
  inboxId: string;
  address: string;
  ts: number;
  status: "online" | "offline";
}

function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    const path = url.pathname.replace(/\/+$/, "") || "";
    return `${url.protocol}//${url.hostname.toLowerCase()}${path}`;
  } catch {
    return DEFAULT_CLIPPY_ROOM_URL;
  }
}

async function hashUrl(raw: string): Promise<string> {
  const normalized = normalizeUrl(raw);
  const data = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getOrCreateEphemeralAccount() {
  let pk: `0x${string}` | null = null;
  try {
    const stored = localStorage.getItem(EPHEMERAL_KEY_STORAGE);
    if (stored && PRIVATE_KEY_RE.test(stored)) {
      pk = stored as `0x${string}`;
    }
  } catch {
    // Ignore storage errors
  }
  if (!pk) {
    pk = generatePrivateKey();
    try {
      localStorage.setItem(EPHEMERAL_KEY_STORAGE, pk);
    } catch {
      // Ignore storage errors
    }
  }
  return privateKeyToAccount(pk);
}

function parseRelays(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("http://") || s.startsWith("https://"));
}

function normalizeAgentAddress(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  return ETH_ADDRESS_RE.test(trimmed) ? trimmed : DEFAULT_CLIPPY_AGENT_ADDRESS;
}

export class ClippyEngine {
  private options: ClippyEngineOptions;
  private listeners = new Set<(state: ClippyEngineState) => void>();
  private state: ClippyEngineState;

  private client: Client | null = null;
  private activeGroup: Group | null = null;
  private stopStream: (() => void) | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private gun: any = null;
  private gunUnsubs: Array<() => void> = [];
  private timers: number[] = [];

  private presenceMap = new Map<string, ClippyPeer>();
  private inboxToAddress = new Map<string, string>();
  private seenMessageIds = new Set<string>();
  private knownGroupMembers = new Set<string>();
  private activeWindow: GroupWindowRecord | null = null;
  private creatingGroup = false;
  private destroyed = false;

  constructor(options: ClippyEngineOptions) {
    const agentAddress = normalizeAgentAddress(options.agentAddress);
    const roomUrl = normalizeUrl(options.roomUrl || DEFAULT_CLIPPY_ROOM_URL);
    this.options = { ...options, agentAddress, roomUrl };
    this.state = {
      status: "idle",
      statusDetail: "Sleeping",
      error: null,
      myAddress: null,
      myInboxId: null,
      agentAddress,
      roomUrl,
      groupId: null,
      isLeader: false,
      relayConnected: false,
      onlineUsers: [
        {
          inboxId: `bridge:${agentAddress}`,
          address: agentAddress,
          lastSeen: Date.now(),
          isOnline: true,
          isAgent: true,
          synthetic: true,
        },
      ],
      messages: [],
    };
  }

  getState(): ClippyEngineState {
    return this.state;
  }

  subscribe(listener: (state: ClippyEngineState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<ClippyEngineState>): void {
    if (this.destroyed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }

  /** Keep only the most recent window of messages (see MAX_RETAINED_MESSAGES). */
  private retainRecent(messages: ClippyMessage[]): ClippyMessage[] {
    return messages.length > MAX_RETAINED_MESSAGES
      ? messages.slice(-MAX_RETAINED_MESSAGES)
      : messages;
  }

  /** Bound the dedupe set FIFO-style (Set iterates in insertion order). */
  private pruneSeenIds(): void {
    while (this.seenMessageIds.size > MAX_SEEN_IDS) {
      const oldest = this.seenMessageIds.values().next().value;
      if (oldest === undefined) break;
      this.seenMessageIds.delete(oldest);
    }
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    // "connecting_room" matters: it lasts seconds (XMTP client ready, room
    // join pending), and widget + Shoutbox surfaces can both call start()
    // in that window — a second run would create a duplicate Gun instance
    // and double every presence timer/subscription on this engine.
    if (
      this.state.status === "initializing" ||
      this.state.status === "connecting_room" ||
      this.state.status === "ready"
    )
      return;

    this.setState({
      status: "initializing",
      statusDetail: "Saying hello…",
      error: null,
    });

    try {
      const [{ Client, IdentifierKind }, gunMod] = await Promise.all([
        import("@xmtp/browser-sdk"),
        import("gun"),
      ]);
      if (this.destroyed) return;

      const account = getOrCreateEphemeralAccount();
      const myAddress = account.address.toLowerCase();

      const signer: Signer = {
        type: "EOA",
        getIdentifier: () => ({
          identifier: myAddress,
          identifierKind: IdentifierKind.Ethereum,
        }),
        signMessage: async (message: string) => {
          const sig = await account.signMessage({ message });
          return toBytes(sig);
        },
      };

      const clientCacheKey = `${this.options.xmtpEnv}:${myAddress}`;
      let clientPromise = sharedXmtpClients.get(clientCacheKey);
      if (!clientPromise) {
        const clientOptions: NetworkOptions &
          DeviceSyncOptions &
          StorageOptions &
          OtherOptions = { env: this.options.xmtpEnv };
        clientPromise = Client.create(signer, clientOptions).catch((err) => {
          sharedXmtpClients.delete(clientCacheKey);
          throw err;
        });
        sharedXmtpClients.set(clientCacheKey, clientPromise);
      }
      const client = await clientPromise;
      if (this.destroyed) return;

      this.client = client;
      const myInboxId = client.inboxId;
      if (!myInboxId) {
        throw new Error("XMTP client initialized without an inboxId.");
      }
      this.inboxToAddress.set(myInboxId, myAddress);

      this.setState({
        status: "connecting_room",
        statusDetail: "Joining the chat room…",
        myAddress,
        myInboxId,
      });

      const roomKey = await hashUrl(this.options.roomUrl);
      const relays = parseRelays(this.options.gunRelays);

      // Start GunDB presence & group coordination (wire-compatible with web3-shoutbox)
      const Gun = gunMod.default ?? gunMod;
      this.gun = Gun({ peers: relays, localStorage: false, radisk: false });

      const selfPeer: ClippyPeer = {
        inboxId: myInboxId,
        address: myAddress,
        lastSeen: Date.now(),
        isOnline: true,
        isSelf: true,
      };
      this.presenceMap.set(myInboxId, selfPeer);
      this.refreshOnlineUsers();

      this.startGunPresence(roomKey, myInboxId, myAddress);
      this.subscribeGunGroup(roomKey);

      // Wait briefly for GunDB relay to sync any existing group or peers;
      // if no group exists after 3s (either we're elected leader or relay is offline),
      // bootstrap or reuse our room group with the standing agent address.
      const bootTimer = window.setTimeout(() => {
        if (!this.destroyed && !this.activeGroup) {
          void this.ensureGroupAsLeaderOrFallback(roomKey);
        }
      }, 3000);
      this.timers.push(bootTimer);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.setState({
        status: "error",
        statusDetail: "Connection failed",
        error: msg,
      });
    }
  }

  private startGunPresence(roomKey: string, myInboxId: string, myAddress: string): void {
    if (!this.gun) return;
    const roomPresenceRef = this.gun.get(GUN_NAMESPACE).get("presence").get(roomKey);
    const selfRef = roomPresenceRef.get(myInboxId);

    const publishHeartbeat = () => {
      if (this.destroyed) return;
      const payload: GunPresenceRecord = {
        inboxId: myInboxId,
        address: myAddress,
        ts: Date.now(),
        status: "online",
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      selfRef.put(payload, (ack: any) => {
        if (!this.destroyed && ack && !ack.err) {
          if (!this.state.relayConnected) {
            this.setState({ relayConnected: true });
          }
        }
      });
    };

    publishHeartbeat();
    // Join burst: quick re-writes so peers and the shoutbox leader see us
    // within ~1-3s instead of waiting for the 10s heartbeat (matches shoutbox).
    for (const delay of [1_000, 3_000]) {
      const burstTimer = window.setTimeout(publishHeartbeat, delay);
      this.timers.push(burstTimer);
    }
    const hbTimer = window.setInterval(publishHeartbeat, HEARTBEAT_INTERVAL_MS);
    this.timers.push(hbTimer);

    const pruneTimer = window.setInterval(() => {
      if (this.destroyed) return;
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.presenceMap.entries()) {
        if (id === myInboxId) continue;
        const alive = now - peer.lastSeen < PRESENCE_STALE_MS;
        if (peer.isOnline !== alive) {
          peer.isOnline = alive;
          changed = true;
        }
      }
      if (changed) this.refreshOnlineUsers();
    }, 5000);
    this.timers.push(pruneTimer);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = roomPresenceRef.map().on((data: any, key: string) => {
      if (this.destroyed || !data || !key || !data.address) return;
      const ts = typeof data.ts === "number" ? data.ts : 0;
      const isOnline = data.status === "online" && Date.now() - ts < PRESENCE_STALE_MS;
      const addr = String(data.address).toLowerCase();
      this.inboxToAddress.set(key, addr);
      this.presenceMap.set(key, {
        inboxId: key,
        address: addr,
        lastSeen: ts,
        isOnline,
        isSelf: key === myInboxId,
      });
      this.refreshOnlineUsers();

      // If we are leader with an active group, add newly arrived online peers
      if (isOnline && this.activeGroup && this.state.isLeader && !this.knownGroupMembers.has(addr)) {
        void this.addPeersToActiveGroup([addr]);
      }
    });

    this.gunUnsubs.push(() => {
      try {
        selfRef.put({ ts: 0, status: "offline" });
        handler?.off?.();
      } catch {
        // Best-effort cleanup
      }
    });
  }

  private subscribeGunGroup(roomKey: string): void {
    if (!this.gun) return;
    const ref = this.gun.get(GUN_NAMESPACE).get("groups").get(roomKey);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ref.on((data: any) => {
      if (this.destroyed || !data || !data.groupId) return;
      const record: GroupWindowRecord = {
        groupId: String(data.groupId),
        epoch: Number(data.epoch ?? 1),
        createdBy: String(data.createdBy ?? ""),
        createdAt: Number(data.createdAt ?? Date.now()),
        expiresAt: Number(data.expiresAt ?? Date.now() + SLIDING_WINDOW_MINUTES * 60_000),
        windowMinutes: Number(data.windowMinutes ?? SLIDING_WINDOW_MINUTES),
      };
      if (record.expiresAt <= Date.now()) return;
      if (this.activeWindow) {
        // Follow shoutbox conflict resolution: higher epoch wins; same epoch lowest groupId wins
        if (record.epoch < this.activeWindow.epoch) return;
        if (
          record.epoch === this.activeWindow.epoch &&
          record.groupId > this.activeWindow.groupId
        ) {
          return;
        }
      }
      this.activeWindow = record;

      if (!this.activeGroup || this.activeGroup.id !== record.groupId) {
        void this.joinExistingGroup(record, roomKey);
      }
    });

    this.gunUnsubs.push(() => {
      try {
        ref.off();
      } catch {
        // Best-effort cleanup
      }
    });
  }

  private computeLeader(): string | null {
    const onlineHumans = Array.from(this.presenceMap.values()).filter((p) => p.isOnline);
    if (onlineHumans.length === 0) return this.state.myInboxId;
    if (this.activeWindow?.createdBy) {
      const creatorOnline = onlineHumans.find((p) => p.inboxId === this.activeWindow?.createdBy);
      if (creatorOnline) return creatorOnline.inboxId;
    }
    let lowest = onlineHumans[0].inboxId;
    for (let i = 1; i < onlineHumans.length; i++) {
      if (onlineHumans[i].inboxId < lowest) lowest = onlineHumans[i].inboxId;
    }
    return lowest;
  }

  private refreshOnlineUsers(): void {
    const agentAddr = this.options.agentAddress;
    const humans = Array.from(this.presenceMap.values()).filter((p) => p.isOnline);
    const hasAgent = humans.some((p) => p.address.toLowerCase() === agentAddr);
    const list: ClippyPeer[] = hasAgent
      ? humans
      : [
          {
            inboxId: `bridge:${agentAddr}`,
            address: agentAddr,
            lastSeen: Date.now(),
            isOnline: true,
            isAgent: true,
            synthetic: true,
          },
          ...humans,
        ];
    const leaderId = this.computeLeader();
    this.setState({
      onlineUsers: list,
      isLeader: leaderId !== null && leaderId === this.state.myInboxId,
    });
  }

  private isGroupOrphaned(record: GroupWindowRecord): boolean {
    if (!record.createdBy) return false;
    const creator = this.presenceMap.get(record.createdBy);
    return !(creator && creator.isOnline);
  }

  private async joinExistingGroup(record: GroupWindowRecord, roomKey: string): Promise<void> {
    if (!this.client || this.destroyed) return;
    const { groupId } = record;
    try {
      this.setState({ statusDetail: "Catching up on the room…" });
      const deadline = Date.now() + JOIN_POLL_MAX_MS;
      while (!this.destroyed && (!this.activeGroup || this.activeGroup.id !== groupId)) {
        // Stop polling if a newer group superseded this one
        if (this.activeWindow && this.activeWindow.groupId !== groupId) return;

        await this.client.conversations.sync();
        if (this.destroyed) return;
        const conv = await this.client.conversations.getConversationById(groupId);
        if (conv && "sendText" in conv) {
          await this.attachGroup(conv as Group);
          return;
        }

        if (Date.now() >= deadline) break;
        await sleep(JOIN_POLL_INTERVAL_MS);
      }

      if (this.destroyed || this.activeGroup) return;
      // After grace period: if the advertised group is orphaned (creator offline)
      // and we are elected leader, or if the relay is unreachable, take over with epoch + 1.
      if (
        (this.computeLeader() === this.state.myInboxId && this.isGroupOrphaned(record)) ||
        !this.state.relayConnected
      ) {
        await this.ensureGroupAsLeaderOrFallback(roomKey, record.epoch + 1);
      }
    } catch (error) {
      console.warn("[clippy] failed to join existing group:", error);
    }
  }

  private async ensureGroupAsLeaderOrFallback(roomKey: string, targetEpoch?: number): Promise<void> {
    if (!this.client || this.destroyed || this.activeGroup || this.creatingGroup) return;
    this.creatingGroup = true;
    try {
      const { IdentifierKind } = await import("@xmtp/browser-sdk");
      const groupName = normalizeUrl(this.options.roomUrl);

      // First check if we already belong to an active group for this room
      await this.client.conversations.sync();
      const existingGroups = await this.client.conversations.listGroups();
      const matching = existingGroups.find((g) => g.name === groupName);
      if (matching && !this.state.relayConnected) {
        await this.attachGroup(matching);
        return;
      }

      // Collect online peers + standing agent address
      const candidateSet = new Set<string>([this.options.agentAddress]);
      for (const peer of this.presenceMap.values()) {
        if (peer.isOnline && peer.address && peer.address !== this.state.myAddress) {
          candidateSet.add(peer.address.toLowerCase());
        }
      }
      const candidates = Array.from(candidateSet);

      // Filter to reachable XMTP inboxes so one bad peer doesn't break group creation
      let reachable = candidates;
      try {
        const canMap = await this.client.canMessage(
          candidates.map((identifier) => ({
            identifier,
            identifierKind: IdentifierKind.Ethereum,
          })),
        );
        const filtered = candidates.filter((addr) => canMap.get(addr) === true);
        if (filtered.length > 0) reachable = filtered;
      } catch {
        // Fail open on transient reachability error
      }

      this.setState({ statusDetail: "Setting up the room…" });
      const group = await this.client.conversations.createGroupWithIdentifiers(
        reachable.map((identifier) => ({
          identifier,
          identifierKind: IdentifierKind.Ethereum,
        })),
        { groupName },
      );

      for (const addr of reachable) this.knownGroupMembers.add(addr);

      // Publish group window to GunDB so other desktop/shoutbox users join the same group.
      // Use sequential epochs (1, 2, 3...) matching web3-shoutbox-platform.
      if (this.gun && this.state.myInboxId) {
        const now = Date.now();
        const epoch = targetEpoch ?? (this.activeWindow ? this.activeWindow.epoch + 1 : 1);
        const record: GroupWindowRecord = {
          groupId: group.id,
          epoch,
          createdBy: this.state.myInboxId,
          createdAt: now,
          expiresAt: now + SLIDING_WINDOW_MINUTES * 60_000,
          windowMinutes: SLIDING_WINDOW_MINUTES,
        };
        this.activeWindow = record;
        this.gun.get(GUN_NAMESPACE).get("groups").get(roomKey).put(record);
      }

      await this.attachGroup(group);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.setState({
        status: "error",
        statusDetail: "Couldn't join the chat room",
        error: msg,
      });
    } finally {
      this.creatingGroup = false;
    }
  }

  private async addPeersToActiveGroup(addresses: string[]): Promise<void> {
    if (!this.activeGroup || addresses.length === 0) return;
    try {
      const { IdentifierKind } = await import("@xmtp/browser-sdk");
      await this.activeGroup.addMembersByIdentifiers(
        addresses.map((identifier) => ({
          identifier: identifier.toLowerCase(),
          identifierKind: IdentifierKind.Ethereum,
        })),
      );
      for (const a of addresses) this.knownGroupMembers.add(a.toLowerCase());
    } catch {
      // Ignore already-added or transient errors
    }
  }

  private async attachGroup(group: Group): Promise<void> {
    if (this.destroyed) return;
    if (this.stopStream) {
      this.stopStream();
      this.stopStream = null;
    }

    this.activeGroup = group;
    await group.sync();
    if (this.destroyed) return;

    // Allow welcome side-effects & MLS key packages to settle, then flush pending commits
    // (mirrors web3-shoutbox-platform's useXmtpConversation sequence).
    await sleep(POST_MEMBER_SETTLE_BUFFER_MS);
    if (this.destroyed) return;
    try {
      await group.publishMessages();
    } catch {
      // Best-effort flush
    }
    await group.sync();
    if (this.destroyed) return;

    // Populate inboxId -> Ethereum address mapping from group members
    try {
      const members = await group.members();
      for (const m of members) {
        const eth = m.accountIdentifiers?.[0]?.identifier?.toLowerCase();
        if (eth) {
          this.inboxToAddress.set(m.inboxId, eth);
          this.knownGroupMembers.add(eth);
        }
      }
    } catch {
      // Best-effort member resolution
    }

    // Load recent history
    const history = await group.messages();
    const initialMessages: ClippyMessage[] = [];
    for (const raw of history) {
      if (typeof raw.content !== "string") continue;
      if (this.seenMessageIds.has(raw.id)) continue;
      this.seenMessageIds.add(raw.id);
      initialMessages.push(this.toClippyMessage(raw, group.id));
    }
    initialMessages.sort((a, b) => a.timestamp - b.timestamp);
    this.pruneSeenIds();

    // Publish initial history immediately so messages arriving on the stream
    // during the settle window append cleanly rather than getting overwritten.
    this.setState({
      statusDetail: "Almost there…",
      groupId: group.id,
      messages: this.retainRecent(initialMessages),
    });

    // Start live stream before unlocking composer so early replies aren't missed
    let ended = false;
    let endFn: (() => void) | null = null;
    this.stopStream = () => {
      ended = true;
      endFn?.();
    };

    void (async () => {
      try {
        const stream = await group.stream({
          disableSync: true,
          onError: (err) => {
            console.warn("[clippy] XMTP stream error:", err.message);
          },
        });
        endFn = () => {
          if (typeof stream.end === "function") {
            void stream.end();
          } else {
            void stream.return();
          }
        };
        if (ended) {
          endFn();
          return;
        }
        for await (const msg of stream) {
          if (ended || this.destroyed) break;
          if (!msg || typeof msg.content !== "string") continue;
          if (this.seenMessageIds.has(msg.id)) continue;
          this.seenMessageIds.add(msg.id);

          // Resolve unknown sender inbox if needed
          if (!this.inboxToAddress.has(msg.senderInboxId)) {
            try {
              const members = await group.members();
              for (const m of members) {
                const eth = m.accountIdentifiers?.[0]?.identifier?.toLowerCase();
                if (eth) this.inboxToAddress.set(m.inboxId, eth);
              }
            } catch {
              // Ignore
            }
          }

          const mapped = this.toClippyMessage(msg, group.id);
          this.pruneSeenIds();
          this.setState({
            messages: this.retainRecent([...this.state.messages, mapped]),
          });
        }
      } catch (err) {
        if (!ended && !this.destroyed) {
          console.warn("[clippy] stream closed:", err);
        }
      }
    })();

    // Give the stream worker time to settle and perform one final catch-up sync
    await sleep(READY_AFTER_STREAM_START_MS);
    if (this.destroyed) return;
    try {
      await group.sync();
      const catchUp = await group.messages();
      const extra: ClippyMessage[] = [];
      for (const raw of catchUp) {
        if (typeof raw.content !== "string") continue;
        if (this.seenMessageIds.has(raw.id)) continue;
        this.seenMessageIds.add(raw.id);
        extra.push(this.toClippyMessage(raw, group.id));
      }
      this.pruneSeenIds();
      if (extra.length > 0) {
        const merged = [...this.state.messages, ...extra].sort((a, b) => a.timestamp - b.timestamp);
        this.setState({ messages: this.retainRecent(merged) });
      }
    } catch {
      // Best-effort catch-up
    }

    this.setState({
      status: "ready",
      statusDetail: "Connected",
      error: null,
      groupId: group.id,
    });
    this.refreshOnlineUsers();
  }

  private toClippyMessage(
    raw: { id: string; senderInboxId: string; content: unknown; sentAt: Date },
    groupId: string,
  ): ClippyMessage {
    const resolvedAddr = (this.inboxToAddress.get(raw.senderInboxId) ?? "").toLowerCase();
    let role: "agent" | "self" | "user" = "user";
    if (raw.senderInboxId === this.state.myInboxId) {
      role = "self";
    } else if (resolvedAddr && resolvedAddr === this.options.agentAddress) {
      role = "agent";
    }
    return {
      id: raw.id,
      senderInboxId: raw.senderInboxId,
      senderAddress: resolvedAddr,
      role,
      content: typeof raw.content === "string" ? raw.content : String(raw.content ?? ""),
      timestamp: raw.sentAt.getTime(),
      groupId,
    };
  }

  async sendMessage(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > CLIPPY_MESSAGE_MAX_LENGTH) {
      throw new Error(
        `Message is ${trimmed.length} characters (max ${CLIPPY_MESSAGE_MAX_LENGTH}).`,
      );
    }
    if (!this.activeGroup) {
      throw new Error("Room is not connected yet.");
    }
    await this.activeGroup.sendText(trimmed);
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.timers) window.clearInterval(t);
    this.timers = [];
    this.stopStream?.();
    this.stopStream = null;
    for (const unsub of this.gunUnsubs) unsub();
    this.gunUnsubs = [];
    this.listeners.clear();
  }
}
