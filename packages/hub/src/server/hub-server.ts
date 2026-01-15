import { WebSocketServer, WebSocket } from 'ws';
import type { 
  AgentMessage,
  HubConnectedMessage,
  BroadcastUserJoinedMessage,
  BroadcastUserLeftMessage,
} from '@anthropic-for-korea/intent-hub-shared';
import { 
  parseMessage, 
  serializeMessage, 
  createMessage,
  generateSessionId,
} from '@anthropic-for-korea/intent-hub-shared';
import { SessionManager } from '../state/session-manager.js';
import { LockManager } from '../core/lock-manager.js';
import { MessageHandler } from './message-handler.js';

export interface HubServerOptions {
  port: number;
  host?: string;
}

export interface ConnectedClient {
  socket: WebSocket;
  sessionId: string;
  userId: string;
  username: string;
  projectPath: string;
  connectedAt: number;
}

export class HubServer {
  private wss: WebSocketServer | null = null;
  private clients: Map<string, ConnectedClient> = new Map();
  private sessionManager: SessionManager;
  private lockManager: LockManager;
  private messageHandler: MessageHandler;

  constructor(private options: HubServerOptions) {
    this.sessionManager = new SessionManager();
    this.lockManager = new LockManager();
    this.messageHandler = new MessageHandler(
      this.sessionManager,
      this.lockManager,
      this.sendToClient.bind(this),
      this.broadcast.bind(this)
    );
  }

  start(): void {
    this.wss = new WebSocketServer({ 
      port: this.options.port,
      host: this.options.host ?? '0.0.0.0',
    });

    this.wss.on('connection', (socket) => {
      this.handleConnection(socket);
    });

    this.wss.on('error', (error) => {
      console.error('[Hub] Server error:', error);
    });

    console.log(`[Hub] Server started on ${this.options.host ?? '0.0.0.0'}:${this.options.port}`);
  }

  stop(): void {
    if (this.wss) {
      for (const client of this.clients.values()) {
        client.socket.close();
      }
      this.clients.clear();
      this.wss.close();
      this.wss = null;
      console.log('[Hub] Server stopped');
    }
  }

  private handleConnection(socket: WebSocket): void {
    const tempSessionId = generateSessionId();
    
    socket.on('message', (data) => {
      const message = parseMessage(data.toString());
      if (!message) {
        console.warn('[Hub] Invalid message received');
        return;
      }

      this.handleMessage(socket, tempSessionId, message as AgentMessage);
    });

    socket.on('close', () => {
      this.handleDisconnection(tempSessionId);
    });

    socket.on('error', (error) => {
      console.error(`[Hub] Socket error for session ${tempSessionId}:`, error);
    });
  }

  private handleMessage(socket: WebSocket, tempSessionId: string, message: AgentMessage): void {
    if (message.type === 'agent:connect') {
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

      const response = createMessage<HubConnectedMessage>('hub:connected', {
        payload: {
          sessionId,
          activeLocks: this.lockManager.getActiveLocks().map(lock => ({
            domainId: lock.domainId,
            username: lock.username,
          })),
        },
      });
      this.sendToClient(sessionId, response);

      const joinBroadcast = createMessage<BroadcastUserJoinedMessage>('broadcast:user:joined', {
        payload: {
          userId: client.userId,
          username: client.username,
        },
      });
      this.broadcastExcept(sessionId, joinBroadcast);

      console.log(`[Hub] Client connected: ${client.username} (${sessionId})`);
      return;
    }

    const client = this.findClientBySocket(socket);
    if (!client) {
      console.warn('[Hub] Message from unknown client');
      return;
    }

    this.messageHandler.handle(client.sessionId, message);
  }

  private handleDisconnection(sessionId: string): void {
    const client = this.clients.get(sessionId);
    if (!client) {
      for (const [sid, c] of this.clients) {
        if (c.socket.readyState === WebSocket.CLOSED) {
          this.performDisconnection(sid, c);
        }
      }
      return;
    }

    this.performDisconnection(sessionId, client);
  }

  private performDisconnection(sessionId: string, client: ConnectedClient): void {
    this.lockManager.releaseAllForUser(client.userId);
    this.sessionManager.removeSession(sessionId);
    this.clients.delete(sessionId);

    const leaveBroadcast = createMessage<BroadcastUserLeftMessage>('broadcast:user:left', {
      payload: {
        userId: client.userId,
        username: client.username,
      },
    });
    this.broadcast(leaveBroadcast);

    console.log(`[Hub] Client disconnected: ${client.username} (${sessionId})`);
  }

  private findClientBySocket(socket: WebSocket): ConnectedClient | undefined {
    for (const client of this.clients.values()) {
      if (client.socket === socket) {
        return client;
      }
    }
    return undefined;
  }

  private sendToClient(sessionId: string, message: HubConnectedMessage | BroadcastUserJoinedMessage | BroadcastUserLeftMessage | any): void {
    const client = this.clients.get(sessionId);
    if (client && client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(serializeMessage(message));
    }
  }

  private broadcast(message: BroadcastUserJoinedMessage | BroadcastUserLeftMessage | any): void {
    const serialized = serializeMessage(message);
    for (const client of this.clients.values()) {
      if (client.socket.readyState === WebSocket.OPEN) {
        client.socket.send(serialized);
      }
    }
  }

  private broadcastExcept(excludeSessionId: string, message: BroadcastUserJoinedMessage | BroadcastUserLeftMessage | any): void {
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
}
