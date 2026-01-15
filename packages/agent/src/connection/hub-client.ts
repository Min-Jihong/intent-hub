import WebSocket from "ws";
import type {
  AgentConnectMessage,
  AgentIntentSubmitMessage,
  AgentHeartbeatMessage,
  HubMessage,
  BroadcastMessage,
} from "@jhmin/intent-hub-shared";
import { createMessage, parseMessage, serializeMessage } from "@jhmin/intent-hub-shared";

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
  verbose?: boolean;
}

export class HubClient {
  private ws: WebSocket | null = null;
  private sessionId: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private isConnecting = false;
  private shouldReconnect = true;

  constructor(private options: HubClientOptions) {}

  private log(message: string): void {
    if (this.options.verbose !== false) {
      console.log(`[HubClient] ${message}`);
    }
  }

  private logError(message: string, error?: Error): void {
    console.error(`[HubClient] ❌ ${message}`, error?.message || "");
  }

  connect(): void {
    if (this.ws || this.isConnecting) return;

    this.isConnecting = true;
    this.shouldReconnect = true;

    this.log(`연결 시도: ${this.options.hubUrl}`);

    try {
      this.ws = new WebSocket(this.options.hubUrl);

      this.ws.on("open", () => {
        this.isConnecting = false;
        this.log(`TCP 연결 성공, WebSocket 핸드셰이크 완료`);
        this.sendConnect();
        this.startHeartbeat();
      });

      this.ws.on("message", (data) => {
        const message = parseMessage(data.toString());
        if (message) {
          this.handleMessage(message as HubMessage | BroadcastMessage);
        }
      });

      this.ws.on("close", (code, reason) => {
        this.log(`연결 종료 (code: ${code}, reason: ${reason || "none"})`);
        this.cleanup();
        this.options.onDisconnected?.();
        this.scheduleReconnect();
      });

      this.ws.on("error", (error: NodeJS.ErrnoException) => {
        this.handleConnectionError(error);
        this.options.onError?.(error);
      });
    } catch (error) {
      this.isConnecting = false;
      this.handleConnectionError(error as NodeJS.ErrnoException);
      this.options.onError?.(error as Error);
      this.scheduleReconnect();
    }
  }

  private handleConnectionError(error: NodeJS.ErrnoException): void {
    const code = error.code || "UNKNOWN";
    let solution = "";

    switch (code) {
      case "ECONNREFUSED":
        solution = "서버가 실행되지 않았거나 포트가 다릅니다. 서버 주소 확인 필요";
        break;
      case "EHOSTUNREACH":
        solution = "호스트에 도달할 수 없습니다. 네트워크 연결 확인";
        break;
      case "ETIMEDOUT":
        solution = "연결 시간 초과. 방화벽 설정 확인 필요";
        break;
      case "ENOTFOUND":
        solution = "호스트를 찾을 수 없습니다. URL 확인 필요";
        break;
      default:
        solution = "네트워크 상태 확인";
    }

    this.logError(`연결 실패 (${code}): ${error.message}`);
    console.error(`[HubClient] 💡 해결책: ${solution}`);
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.cleanup();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.log("연결 해제");
  }

  submitIntent(prompt: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected to hub");
    }

    const message = createMessage<AgentIntentSubmitMessage>("agent:intent:submit", {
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

    const message = createMessage<AgentConnectMessage>("agent:connect", {
      payload: {
        userId: this.options.userId,
        username: this.options.username,
        projectPath: this.options.projectPath,
      },
    });
    this.ws.send(serializeMessage(message));
  }

  private handleMessage(message: HubMessage | BroadcastMessage): void {
    if (message.type === "hub:connected") {
      this.sessionId = (message as any).payload.sessionId;
      this.log(`✅ 허브 연결 완료 [session: ${this.sessionId}]`);
      this.options.onConnected?.(this.sessionId!);
    }

    this.options.onMessage?.(message);
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const message = createMessage<AgentHeartbeatMessage>("agent:heartbeat", {});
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
    this.log(`${interval / 1000}초 후 재연결 시도...`);
    this.reconnectTimer = setTimeout(() => {
      this.ws = null;
      this.connect();
    }, interval);
  }
}
