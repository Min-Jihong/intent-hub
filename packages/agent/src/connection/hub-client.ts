import WebSocket from 'ws';
import type {
  AgentConnectMessage,
  AgentIntentSubmitMessage,
  AgentHeartbeatMessage,
  HubMessage,
  BroadcastMessage,
} from '@anthropic-for-korea/intent-hub-shared';
import { createMessage, parseMessage, serializeMessage } from '@anthropic-for-korea/intent-hub-shared';

export interface HubClientOptions {
  hubUrl: string;
  userId: string;
  username: string;
  projectPath: string;
  onConnected?: (sessionId: string) => void;
  onDisconnected?: () => void;
  onMessage?: (message: HubMessage | BroadcastMessage) => void;
  onError?: (error: Error) => void;
  reconnectInterval?: number;
}

export class HubClient {
  private ws: WebSocket | null = null;
  private sessionId: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private isConnecting = false;
  private shouldReconnect = true;

  constructor(private options: HubClientOptions) {}

  connect(): void {
    if (this.ws || this.isConnecting) return;
    
    this.isConnecting = true;
    this.shouldReconnect = true;

    try {
      this.ws = new WebSocket(this.options.hubUrl);
      
      this.ws.on('open', () => {
        this.isConnecting = false;
        this.sendConnect();
        this.startHeartbeat();
      });

      this.ws.on('message', (data) => {
        const message = parseMessage(data.toString());
        if (message) {
          this.handleMessage(message as HubMessage | BroadcastMessage);
        }
      });

      this.ws.on('close', () => {
        this.cleanup();
        this.options.onDisconnected?.();
        this.scheduleReconnect();
      });

      this.ws.on('error', (error) => {
        this.options.onError?.(error);
      });
    } catch (error) {
      this.isConnecting = false;
      this.options.onError?.(error as Error);
      this.scheduleReconnect();
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.cleanup();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  submitIntent(prompt: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected to hub');
    }

    const message = createMessage<AgentIntentSubmitMessage>('agent:intent:submit', {
      payload: { prompt },
    });
    this.ws.send(serializeMessage(message));
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  private sendConnect(): void {
    if (!this.ws) return;

    const message = createMessage<AgentConnectMessage>('agent:connect', {
      payload: {
        userId: this.options.userId,
        username: this.options.username,
        projectPath: this.options.projectPath,
      },
    });
    this.ws.send(serializeMessage(message));
  }

  private handleMessage(message: HubMessage | BroadcastMessage): void {
    if (message.type === 'hub:connected') {
      this.sessionId = (message as any).payload.sessionId;
      this.options.onConnected?.(this.sessionId!);
    }

    this.options.onMessage?.(message);
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const message = createMessage<AgentHeartbeatMessage>('agent:heartbeat', {});
        this.ws.send(serializeMessage(message));
      }
    }, 30000);
  }

  private cleanup(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.sessionId = null;
    this.isConnecting = false;
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return;

    const interval = this.options.reconnectInterval ?? 5000;
    this.reconnectTimer = setTimeout(() => {
      this.ws = null;
      this.connect();
    }, interval);
  }
}
