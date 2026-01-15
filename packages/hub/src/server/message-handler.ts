import type {
  AgentMessage,
  AgentIntentSubmitMessage,
  AgentDecisionMessage,
  HubIntentReceivedMessage,
  HubLockAcquiredMessage,
  HubLockBlockedMessage,
  BroadcastLockUpdateMessage,
  HubMessage,
  BroadcastMessage,
} from "@jhmin/intent-hub-shared";
import { createMessage, generateIntentId } from "@jhmin/intent-hub-shared";
import type { SessionManager } from "../state/session-manager.js";
import type { LockManager } from "../core/lock-manager.js";
import { IntentAnalyzer } from "../core/intent-analyzer.js";

type SendFn = (sessionId: string, message: HubMessage | BroadcastMessage) => void;
type BroadcastFn = (message: BroadcastMessage) => void;

export class MessageHandler {
  private intentAnalyzer: IntentAnalyzer;

  constructor(
    private sessionManager: SessionManager,
    private lockManager: LockManager,
    private send: SendFn,
    private broadcast: BroadcastFn
  ) {
    this.intentAnalyzer = new IntentAnalyzer();
  }

  handle(sessionId: string, message: AgentMessage): void {
    switch (message.type) {
      case "agent:intent:submit":
        this.handleIntentSubmit(sessionId, message);
        break;
      case "agent:decision":
        this.handleDecision(sessionId, message);
        break;
      case "agent:heartbeat":
        break;
      default:
        console.warn(`[MessageHandler] Unknown message type: ${(message as AgentMessage).type}`);
    }
  }

  private handleIntentSubmit(sessionId: string, message: AgentIntentSubmitMessage): void {
    const session = this.sessionManager.getSession(sessionId);
    if (!session) {
      console.warn(`[MessageHandler] Session not found: ${sessionId}`);
      return;
    }

    const intentId = generateIntentId();
    const { prompt } = message.payload;

    const receivedMsg = createMessage<HubIntentReceivedMessage>("hub:intent:received", {
      payload: { intentId },
    });
    this.send(sessionId, receivedMsg);

    const analysis = this.intentAnalyzer.analyze(prompt);
    const domainId = `${analysis.domain}${analysis.subdomain ? ":" + analysis.subdomain : ""}`;

    const existingLock = this.lockManager.getLockForDomain(domainId);

    if (existingLock && existingLock.userId !== session.userId) {
      const blockedMsg = createMessage<HubLockBlockedMessage>("hub:lock:blocked", {
        payload: {
          intentId,
          blockedBy: [
            {
              domain: domainId,
              username: existingLock.username,
              intentSummary: "Currently working on this domain",
            },
          ],
        },
      });
      this.send(sessionId, blockedMsg);
      console.log(
        `[MessageHandler] Intent blocked: ${session.username} blocked by ${existingLock.username} on ${domainId}`
      );
      return;
    }

    this.lockManager.acquireLock(domainId, intentId, session.userId, session.username);

    const acquiredMsg = createMessage<HubLockAcquiredMessage>("hub:lock:acquired", {
      payload: {
        intentId,
        domains: [domainId],
      },
    });
    this.send(sessionId, acquiredMsg);

    const lockUpdateMsg = createMessage<BroadcastLockUpdateMessage>("broadcast:lock:update", {
      payload: {
        locks: this.lockManager.getActiveLocks().map((lock) => ({
          domainId: lock.domainId,
          username: lock.username,
          intentSummary: prompt.slice(0, 50),
        })),
      },
    });
    this.broadcast(lockUpdateMsg);

    console.log(`[MessageHandler] Lock acquired: ${session.username} on ${domainId}`);
  }

  private handleDecision(sessionId: string, message: AgentDecisionMessage): void {
    const { conflictId, choice } = message.payload;
    console.log(`[MessageHandler] Decision received for conflict ${conflictId}: ${choice}`);
  }
}
