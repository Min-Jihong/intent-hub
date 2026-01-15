import type { HubMessage, BroadcastMessage } from "@jhmin/intent-hub-shared";
import { HubClient } from "../connection/hub-client.js";

export interface IntentHubPluginConfig {
  hubUrl: string;
  userId: string;
  username: string;
  projectPath: string;
}

export interface LockInfo {
  domain: string;
  username: string;
  intentSummary: string;
}

export interface BlockedInfo {
  intentId: string;
  blockedBy: Array<{
    domain: string;
    username: string;
    intentSummary: string;
  }>;
}

type MessageCallback = (message: HubMessage | BroadcastMessage) => void;
type ConnectedCallback = (sessionId: string) => void;
type DisconnectedCallback = () => void;
type LockAcquiredCallback = (intentId: string, domains: string[]) => void;
type LockBlockedCallback = (info: BlockedInfo) => void;
type LockUpdateCallback = (locks: LockInfo[]) => void;

export class IntentHubPlugin {
  private client: HubClient | null = null;
  private config: IntentHubPluginConfig | null = null;
  private currentLocks: LockInfo[] = [];

  private messageCallbacks: Set<MessageCallback> = new Set();
  private connectedCallbacks: Set<ConnectedCallback> = new Set();
  private disconnectedCallbacks: Set<DisconnectedCallback> = new Set();
  private lockAcquiredCallbacks: Set<LockAcquiredCallback> = new Set();
  private lockBlockedCallbacks: Set<LockBlockedCallback> = new Set();
  private lockUpdateCallbacks: Set<LockUpdateCallback> = new Set();

  initialize(config: IntentHubPluginConfig): void {
    this.config = config;
    this.client = new HubClient({
      hubUrl: config.hubUrl,
      userId: config.userId,
      username: config.username,
      projectPath: config.projectPath,
      onConnected: (sessionId) => {
        this.connectedCallbacks.forEach((cb) => cb(sessionId));
      },
      onDisconnected: () => {
        this.disconnectedCallbacks.forEach((cb) => cb());
      },
      onMessage: (message) => {
        this.handleMessage(message);
        this.messageCallbacks.forEach((cb) => cb(message));
      },
      onError: (error) => {
        console.error("[IntentHub] Connection error:", error.message);
      },
    });
  }

  connect(): void {
    if (!this.client) {
      throw new Error("Plugin not initialized. Call initialize() first.");
    }
    this.client.connect();
  }

  disconnect(): void {
    this.client?.disconnect();
  }

  submitIntent(prompt: string): void {
    if (!this.client) {
      throw new Error("Plugin not initialized");
    }
    this.client.submitIntent(prompt);
  }

  isConnected(): boolean {
    return this.client?.isConnected() ?? false;
  }

  getSessionId(): string | null {
    return this.client?.getSessionId() ?? null;
  }

  getCurrentLocks(): LockInfo[] {
    return [...this.currentLocks];
  }

  onMessage(callback: MessageCallback): () => void {
    this.messageCallbacks.add(callback);
    return () => this.messageCallbacks.delete(callback);
  }

  onConnected(callback: ConnectedCallback): () => void {
    this.connectedCallbacks.add(callback);
    return () => this.connectedCallbacks.delete(callback);
  }

  onDisconnected(callback: DisconnectedCallback): () => void {
    this.disconnectedCallbacks.add(callback);
    return () => this.disconnectedCallbacks.delete(callback);
  }

  onLockAcquired(callback: LockAcquiredCallback): () => void {
    this.lockAcquiredCallbacks.add(callback);
    return () => this.lockAcquiredCallbacks.delete(callback);
  }

  onLockBlocked(callback: LockBlockedCallback): () => void {
    this.lockBlockedCallbacks.add(callback);
    return () => this.lockBlockedCallbacks.delete(callback);
  }

  onLockUpdate(callback: LockUpdateCallback): () => void {
    this.lockUpdateCallbacks.add(callback);
    return () => this.lockUpdateCallbacks.delete(callback);
  }

  private handleMessage(message: HubMessage | BroadcastMessage): void {
    switch (message.type) {
      case "hub:lock:acquired": {
        const payload = (message as any).payload;
        this.lockAcquiredCallbacks.forEach((cb) => cb(payload.intentId, payload.domains));
        break;
      }
      case "hub:lock:blocked": {
        const payload = (message as any).payload;
        this.lockBlockedCallbacks.forEach((cb) =>
          cb({
            intentId: payload.intentId,
            blockedBy: payload.blockedBy,
          })
        );
        break;
      }
      case "broadcast:lock:update": {
        const payload = (message as any).payload;
        this.currentLocks = payload.locks;
        this.lockUpdateCallbacks.forEach((cb) => cb(this.currentLocks));
        break;
      }
    }
  }
}

export const intentHub = new IntentHubPlugin();
