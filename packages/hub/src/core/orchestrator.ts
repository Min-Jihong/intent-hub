import type { LLMProvider } from "../llm/provider.js";
import { SmartIntentAnalyzer, type SmartIntentAnalysis } from "../llm/smart-analyzer.js";
import { NegotiationEngine, type NegotiationResult, type NegotiationParticipant } from "../llm/negotiation-engine.js";
import { ConflictDetector, type ActiveIntent, type ConflictInfo } from "./conflict-detector.js";
import { LockManager } from "./lock-manager.js";
import { generateIntentId } from "@jhmin/intent-hub-shared";

export interface OrchestratorConfig {
  useLLMAnalysis: boolean;
  autoNegotiate: boolean;
  conflictThreshold: "low" | "medium" | "high";
}

export interface IntentRequest {
  sessionId: string;
  userId: string;
  username: string;
  prompt: string;
}

export interface IntentResponse {
  intentId: string;
  status: "approved" | "blocked" | "negotiating" | "pending_decision";
  analysis: SmartIntentAnalysis;
  domains: string[];
  blockedBy?: {
    username: string;
    domain: string;
    reason: string;
  }[];
  negotiation?: NegotiationResult;
}

type NotifyFn = (sessionId: string, event: string, data: any) => void;

export class Orchestrator {
  private analyzer: SmartIntentAnalyzer;
  private negotiationEngine: NegotiationEngine;
  private conflictDetector: ConflictDetector;
  private lockManager: LockManager;
  private pendingIntents: Map<string, ActiveIntent> = new Map();
  private notify: NotifyFn;

  constructor(provider: LLMProvider, private config: OrchestratorConfig, notify: NotifyFn) {
    this.analyzer = new SmartIntentAnalyzer(provider);
    this.negotiationEngine = new NegotiationEngine(provider);
    this.conflictDetector = new ConflictDetector(this.analyzer);
    this.lockManager = new LockManager();
    this.notify = notify;
  }

  async processIntent(request: IntentRequest): Promise<IntentResponse> {
    const intentId = generateIntentId();

    let analysis: SmartIntentAnalysis;
    if (this.config.useLLMAnalysis) {
      analysis = await this.analyzer.analyze(request.prompt);
    } else {
      analysis = this.analyzer["fallbackAnalysis"](request.prompt);
    }

    const domainId = `${analysis.domain}${analysis.subdomain ? ":" + analysis.subdomain : ""}`;

    const activeIntent: ActiveIntent = {
      intentId,
      sessionId: request.sessionId,
      userId: request.userId,
      username: request.username,
      prompt: request.prompt,
      analysis,
      status: "active",
      startedAt: Date.now(),
    };

    const conflicts = this.conflictDetector.quickConflictCheck(activeIntent);
    const significantConflicts = conflicts.filter((c) =>
      this.config.conflictThreshold === "low"
        ? true
        : this.config.conflictThreshold === "medium"
        ? c.severity !== "low"
        : c.severity === "high"
    );

    if (significantConflicts.length === 0) {
      this.lockManager.acquireLock(domainId, intentId, request.userId, request.username);
      this.conflictDetector.addIntent(activeIntent);

      return {
        intentId,
        status: "approved",
        analysis,
        domains: [domainId],
      };
    }

    const conflict = significantConflicts[0]!;
    const existingIntent = this.conflictDetector.getIntentByUser(conflict.userId1);

    if (!existingIntent) {
      this.lockManager.acquireLock(domainId, intentId, request.userId, request.username);
      this.conflictDetector.addIntent(activeIntent);

      return {
        intentId,
        status: "approved",
        analysis,
        domains: [domainId],
      };
    }

    if (!this.config.autoNegotiate) {
      return {
        intentId,
        status: "blocked",
        analysis,
        domains: [domainId],
        blockedBy: [
          {
            username: existingIntent.username,
            domain: conflict.overlapDomains[0] || domainId,
            reason: conflict.reason,
          },
        ],
      };
    }

    this.pendingIntents.set(intentId, activeIntent);

    const participant1: NegotiationParticipant = {
      sessionId: existingIntent.sessionId,
      userId: existingIntent.userId,
      username: existingIntent.username,
      intent: existingIntent.analysis,
      prompt: existingIntent.prompt,
    };

    const participant2: NegotiationParticipant = {
      sessionId: request.sessionId,
      userId: request.userId,
      username: request.username,
      intent: analysis,
      prompt: request.prompt,
    };

    this.notify(existingIntent.sessionId, "negotiation:start", {
      conflictId: intentId,
      withUser: request.username,
      reason: conflict.reason,
    });

    const negotiationResult = await this.negotiationEngine.startNegotiation(participant1, participant2);

    this.pendingIntents.delete(intentId);

    if (negotiationResult.status === "agreed" && negotiationResult.plan) {
      const firstPhase = negotiationResult.plan.phases[0]!;
      const secondPhase = negotiationResult.plan.phases[1]!;

      if (firstPhase.userId === request.userId) {
        this.lockManager.acquireLock(domainId, intentId, request.userId, request.username);
        this.conflictDetector.addIntent(activeIntent);

        this.notify(existingIntent.sessionId, "negotiation:resolved", {
          conflictId: negotiationResult.conflictId,
          result: "wait",
          message: `${request.username} will go first. You'll be notified when it's your turn.`,
        });

        return {
          intentId,
          status: "approved",
          analysis,
          domains: [domainId],
          negotiation: negotiationResult,
        };
      } else {
        this.notify(existingIntent.sessionId, "negotiation:resolved", {
          conflictId: negotiationResult.conflictId,
          result: "proceed",
          message: `You can proceed first. ${request.username} will wait.`,
        });

        return {
          intentId,
          status: "negotiating",
          analysis,
          domains: [domainId],
          negotiation: negotiationResult,
          blockedBy: [
            {
              username: existingIntent.username,
              domain: conflict.overlapDomains[0] || domainId,
              reason: `Negotiation resolved: ${existingIntent.username} goes first`,
            },
          ],
        };
      }
    }

    if (negotiationResult.requiresUserDecision) {
      this.notify(existingIntent.sessionId, "decision:required", {
        conflictId: negotiationResult.conflictId,
        options: negotiationResult.options,
        reason: negotiationResult.disagreementReason,
      });

      return {
        intentId,
        status: "pending_decision",
        analysis,
        domains: [domainId],
        negotiation: negotiationResult,
      };
    }

    return {
      intentId,
      status: "blocked",
      analysis,
      domains: [domainId],
      blockedBy: [
        {
          username: existingIntent.username,
          domain: conflict.overlapDomains[0] || domainId,
          reason: negotiationResult.disagreementReason || "Negotiation failed",
        },
      ],
      negotiation: negotiationResult,
    };
  }

  completeIntent(intentId: string, userId: string): void {
    const intent = Array.from(this.conflictDetector["activeIntents"].values()).find(
      (i) => i.intentId === intentId && i.userId === userId
    );

    if (intent) {
      intent.status = "completed";
      this.conflictDetector.removeIntent(intentId);

      const domainId = `${intent.analysis.domain}${intent.analysis.subdomain ? ":" + intent.analysis.subdomain : ""}`;
      this.lockManager.releaseLock(domainId, userId);
    }
  }

  getStatus(): {
    activeIntents: number;
    pendingNegotiations: number;
    activeLocks: number;
  } {
    return {
      activeIntents: this.conflictDetector.getActiveIntents().length,
      pendingNegotiations: this.pendingIntents.size,
      activeLocks: this.lockManager.getActiveLocks().length,
    };
  }
}
