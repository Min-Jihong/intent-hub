import { WebSocketServer, WebSocket, type RawData } from "ws";
import type { IncomingMessage } from "http";
import type {
  AgentMessage,
  HubConnectedMessage,
  HubIntentReceivedMessage,
  HubIntentAnalyzedMessage,
  HubLockAcquiredMessage,
  HubLockBlockedMessage,
  HubNegotiationStartMessage,
  HubNegotiationResolvedMessage,
  HubDecisionRequiredMessage,
  BroadcastUserJoinedMessage,
  BroadcastUserLeftMessage,
  BroadcastLockUpdateMessage,
} from "@jhmin/intent-hub-shared";
import { parseMessage, serializeMessage, createMessage, generateSessionId } from "@jhmin/intent-hub-shared";
import { SessionManager } from "../state/session-manager.js";
import { Orchestrator, type OrchestratorConfig, type IntentResponse } from "../core/orchestrator.js";
import type { LLMProvider } from "../llm/provider.js";

export interface SmartHubServerOptions {
  port: number;
  host?: string;
  llmProvider: LLMProvider;
  orchestratorConfig?: Partial<OrchestratorConfig>;
}

export interface ConnectedClient {
  socket: WebSocket;
  sessionId: string;
  userId: string;
  username: string;
  projectPath: string;
  connectedAt: number;
}

export class SmartHubServer {
  private wss: WebSocketServer | null = null;
  private clients: Map<string, ConnectedClient> = new Map();
  private sessionManager: SessionManager;
  private orchestrator: Orchestrator;

  constructor(private options: SmartHubServerOptions) {
    this.sessionManager = new SessionManager();

    const orchestratorConfig: OrchestratorConfig = {
      useLLMAnalysis: options.orchestratorConfig?.useLLMAnalysis ?? true,
      autoNegotiate: options.orchestratorConfig?.autoNegotiate ?? true,
      conflictThreshold: options.orchestratorConfig?.conflictThreshold ?? "medium",
    };

    this.orchestrator = new Orchestrator(options.llmProvider, orchestratorConfig, this.sendNotification.bind(this));
  }

  start(): void {
    this.wss = new WebSocketServer({
      port: this.options.port,
      host: this.options.host ?? "0.0.0.0",
    });

    this.wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
      this.handleConnection(socket, request);
    });

    this.wss.on("error", (error) => {
      console.error("[SmartHub] Server error:", error);
    });

    console.log(`[SmartHub] Server started on ${this.options.host ?? "0.0.0.0"}:${this.options.port}`);
  }

  stop(): void {
    if (this.wss) {
      for (const client of this.clients.values()) {
        client.socket.close();
      }
      this.clients.clear();
      this.wss.close();
      this.wss = null;
      console.log("[SmartHub] Server stopped");
    }
  }

  private handleConnection(socket: WebSocket, request: IncomingMessage): void {
    const tempSessionId = generateSessionId();
    const clientIp = request.socket.remoteAddress || "unknown";

    console.log(`[SmartHub] 연결 시도: ${clientIp} → 핸드셰이크 완료`);

    socket.on("message", async (data) => {
      const message = parseMessage(data.toString());
      if (!message) {
        console.warn(`[SmartHub] 잘못된 메시지 수신 (from: ${clientIp})`);
        return;
      }

      await this.handleMessage(socket, tempSessionId, message as AgentMessage, clientIp);
    });

    socket.on("close", () => {
      this.handleDisconnection(socket);
    });

    socket.on("error", (error) => {
      console.error(`[SmartHub] 소켓 에러 (${clientIp}):`, error.message);
    });
  }

  private async handleMessage(
    socket: WebSocket,
    tempSessionId: string,
    message: AgentMessage,
    clientIp: string = "unknown"
  ): Promise<void> {
    if (message.type === "agent:connect") {
      const sessionId = generateSessionId();
      const client: ConnectedClient = {
        socket,
        sessionId,
        userId: message.payload.userId,
        username: message.payload.username,
        projectPath: message.payload.projectPath,
        connectedAt: Date.now(),
      };

      this.clients.set(sessionId, client);
      this.sessionManager.addSession(sessionId, client.userId, client.username);

      const status = this.orchestrator.getStatus();
      const response = createMessage<HubConnectedMessage>("hub:connected", {
        payload: {
          sessionId,
          activeLocks: [],
        },
      });
      this.sendToClient(sessionId, response);

      const joinBroadcast = createMessage<BroadcastUserJoinedMessage>("broadcast:user:joined", {
        payload: {
          userId: client.userId,
          username: client.username,
        },
      });
      this.broadcastExcept(sessionId, joinBroadcast);

      console.log(`[SmartHub] ✅ 클라이언트 연결 완료: ${client.username} (${clientIp}) [session: ${sessionId}]`);
      return;
    }

    const client = this.findClientBySocket(socket);
    if (!client) {
      console.warn(`[SmartHub] ⚠️ 알 수 없는 클라이언트로부터 메시지 (${clientIp})`);
      return;
    }

    if (message.type === "agent:intent:submit") {
      console.log(`[SmartHub] 📝 Intent 제출: ${client.username} - "${message.payload.prompt.slice(0, 50)}..."`);
      await this.handleIntentSubmit(client, message.payload.prompt);
    } else if (message.type === "agent:decision") {
      console.log(`[SmartHub] 🗳️ 결정: ${client.username} - ${message.payload.choice}`);
    }
  }

  private async handleIntentSubmit(client: ConnectedClient, prompt: string): Promise<void> {
    const receivedMsg = createMessage<HubIntentReceivedMessage>("hub:intent:received", {
      payload: { intentId: "pending" },
    });
    this.sendToClient(client.sessionId, receivedMsg);

    try {
      const response = await this.orchestrator.processIntent({
        sessionId: client.sessionId,
        userId: client.userId,
        username: client.username,
        prompt,
      });

      this.sendIntentResponse(client, response);
      this.broadcastLockUpdate();
    } catch (error) {
      console.error("[SmartHub] Error processing intent:", error);
    }
  }

  private sendIntentResponse(client: ConnectedClient, response: IntentResponse): void {
    const analyzedMsg = createMessage<HubIntentAnalyzedMessage>("hub:intent:analyzed", {
      payload: {
        intentId: response.intentId,
        analysis: {
          domain: response.analysis.domain,
          subdomain: response.analysis.subdomain,
          affectedFiles: response.analysis.affectedFiles,
          semanticTags: response.analysis.semanticTags,
        },
      },
    });
    this.sendToClient(client.sessionId, analyzedMsg);

    if (response.status === "approved") {
      const acquiredMsg = createMessage<HubLockAcquiredMessage>("hub:lock:acquired", {
        payload: {
          intentId: response.intentId,
          domains: response.domains,
        },
      });
      this.sendToClient(client.sessionId, acquiredMsg);
      console.log(`[SmartHub] ${client.username} acquired lock on ${response.domains.join(", ")}`);
    } else if (response.status === "blocked") {
      const blockedMsg = createMessage<HubLockBlockedMessage>("hub:lock:blocked", {
        payload: {
          intentId: response.intentId,
          blockedBy: (response.blockedBy || []).map((b) => ({
            domain: b.domain,
            username: b.username,
            intentSummary: b.reason,
          })),
        },
      });
      this.sendToClient(client.sessionId, blockedMsg);
      console.log(`[SmartHub] ${client.username} blocked: ${response.blockedBy?.map((b) => b.reason).join(", ")}`);
    } else if (response.status === "negotiating" && response.negotiation) {
      if (response.negotiation.status === "agreed") {
        const resolvedMsg = createMessage<HubNegotiationResolvedMessage>("hub:negotiation:resolved", {
          payload: {
            conflictId: response.negotiation.conflictId,
            resolution: {
              type: "auto",
              summary: response.negotiation.proposals.map((p) => p.proposal).join(" / "),
              yourPhase: response.negotiation.plan?.phases.findIndex((p) => p.userId === client.userId) ?? 0,
            },
          },
        });
        this.sendToClient(client.sessionId, resolvedMsg);
      }
    } else if (response.status === "pending_decision" && response.negotiation) {
      const decisionMsg = createMessage<HubDecisionRequiredMessage>("hub:decision:required", {
        payload: {
          conflictId: response.negotiation.conflictId,
          question: response.negotiation.disagreementReason || "How should this conflict be resolved?",
          options: response.negotiation.options || [],
        },
      });
      this.sendToClient(client.sessionId, decisionMsg);
    }
  }

  private sendNotification(sessionId: string, event: string, data: any): void {
    const client = this.clients.get(sessionId);
    if (!client) {
      for (const [sid, c] of this.clients) {
        if (c.sessionId === sessionId || c.userId === sessionId) {
          this.sendNotificationToClient(c, event, data);
          return;
        }
      }
      return;
    }
    this.sendNotificationToClient(client, event, data);
  }

  private sendNotificationToClient(client: ConnectedClient, event: string, data: any): void {
    if (event === "negotiation:start") {
      const msg = createMessage<HubNegotiationStartMessage>("hub:negotiation:start", {
        payload: {
          conflictId: data.conflictId,
          participants: [data.withUser],
          domains: [],
        },
      });
      this.sendToClient(client.sessionId, msg);
    } else if (event === "negotiation:resolved") {
      const msg = createMessage<HubNegotiationResolvedMessage>("hub:negotiation:resolved", {
        payload: {
          conflictId: data.conflictId,
          resolution: {
            type: "auto",
            summary: data.message,
            yourPhase: data.result === "proceed" ? 1 : 2,
          },
        },
      });
      this.sendToClient(client.sessionId, msg);
    } else if (event === "decision:required") {
      const msg = createMessage<HubDecisionRequiredMessage>("hub:decision:required", {
        payload: {
          conflictId: data.conflictId,
          question: data.reason,
          options: data.options,
        },
      });
      this.sendToClient(client.sessionId, msg);
    }
  }

  private broadcastLockUpdate(): void {
    const status = this.orchestrator.getStatus();
    const msg = createMessage<BroadcastLockUpdateMessage>("broadcast:lock:update", {
      payload: {
        locks: [],
      },
    });
    this.broadcast(msg);
  }

  private handleDisconnection(socket: WebSocket): void {
    for (const [sessionId, client] of this.clients) {
      if (client.socket === socket) {
        this.sessionManager.removeSession(sessionId);
        this.clients.delete(sessionId);

        const leaveBroadcast = createMessage<BroadcastUserLeftMessage>("broadcast:user:left", {
          payload: {
            userId: client.userId,
            username: client.username,
          },
        });
        this.broadcast(leaveBroadcast);

        console.log(`[SmartHub] ❌ 클라이언트 연결 종료: ${client.username} [session: ${sessionId}]`);
        return;
      }
    }
  }

  private findClientBySocket(socket: WebSocket): ConnectedClient | undefined {
    for (const client of this.clients.values()) {
      if (client.socket === socket) {
        return client;
      }
    }
    return undefined;
  }

  private sendToClient(sessionId: string, message: any): void {
    const client = this.clients.get(sessionId);
    if (client && client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(serializeMessage(message));
    }
  }

  private broadcast(message: any): void {
    const serialized = serializeMessage(message);
    for (const client of this.clients.values()) {
      if (client.socket.readyState === WebSocket.OPEN) {
        client.socket.send(serialized);
      }
    }
  }

  private broadcastExcept(excludeSessionId: string, message: any): void {
    const serialized = serializeMessage(message);
    for (const [sessionId, client] of this.clients) {
      if (sessionId !== excludeSessionId && client.socket.readyState === WebSocket.OPEN) {
        client.socket.send(serialized);
      }
    }
  }

  getConnectedClients(): ConnectedClient[] {
    return Array.from(this.clients.values());
  }

  getClientCount(): number {
    return this.clients.size;
  }

  getOrchestratorStatus(): ReturnType<Orchestrator["getStatus"]> {
    return this.orchestrator.getStatus();
  }
}
