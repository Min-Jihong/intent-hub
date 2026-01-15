import type { LLMProvider, LLMMessage } from './provider.js';
import type { SmartIntentAnalysis } from './smart-analyzer.js';
import type { ExecutionPlan, ExecutionPhase } from '@anthropic-for-korea/intent-hub-shared';
import { generateConflictId } from '@anthropic-for-korea/intent-hub-shared';

export interface NegotiationParticipant {
  sessionId: string;
  userId: string;
  username: string;
  intent: SmartIntentAnalysis;
  prompt: string;
}

export interface NegotiationProposal {
  fromUserId: string;
  fromUsername: string;
  proposal: string;
  suggestedOrder: string[];
  reasoning: string;
}

export interface NegotiationResult {
  conflictId: string;
  status: 'agreed' | 'disagreed' | 'timeout';
  plan?: ExecutionPlan;
  proposals: NegotiationProposal[];
  disagreementReason?: string;
  requiresUserDecision: boolean;
  options?: Array<{
    id: string;
    description: string;
    proposedBy: string;
  }>;
}

const NEGOTIATION_SYSTEM_PROMPT = `You are an AI agent helping coordinate work between team members.
Two developers want to work on potentially overlapping parts of the codebase.
Your job is to propose a plan that minimizes conflicts and maximizes parallel work.

Consider:
1. Which work can be done in parallel without conflicts?
2. Which work has dependencies and should be sequenced?
3. Can one person define interfaces/contracts first that the other can use?
4. Is there a natural order (e.g., backend before frontend)?

Respond in JSON:
{
  "proposal": "brief description of your proposed approach",
  "suggestedOrder": ["userId who should go first", "userId who should go second"],
  "reasoning": "why this order makes sense",
  "canWorkInParallel": boolean,
  "parallelStrategy": "if parallel is possible, how to divide the work",
  "sharedInterface": "any interface/contract that should be agreed upon first"
}`;

export class NegotiationEngine {
  private activeNegotiations: Map<string, {
    participants: NegotiationParticipant[];
    proposals: NegotiationProposal[];
    startedAt: number;
  }> = new Map();

  constructor(private provider: LLMProvider) {}

  async startNegotiation(
    participant1: NegotiationParticipant,
    participant2: NegotiationParticipant
  ): Promise<NegotiationResult> {
    const conflictId = generateConflictId();
    
    this.activeNegotiations.set(conflictId, {
      participants: [participant1, participant2],
      proposals: [],
      startedAt: Date.now(),
    });

    const proposal1 = await this.getProposal(participant1, participant2);
    const proposal2 = await this.getProposal(participant2, participant1);

    const negotiation = this.activeNegotiations.get(conflictId)!;
    negotiation.proposals.push(proposal1, proposal2);

    const consensus = await this.findConsensus(proposal1, proposal2, participant1, participant2);

    this.activeNegotiations.delete(conflictId);

    return {
      conflictId,
      ...consensus,
      proposals: [proposal1, proposal2],
    };
  }

  private async getProposal(
    self: NegotiationParticipant,
    other: NegotiationParticipant
  ): Promise<NegotiationProposal> {
    const messages: LLMMessage[] = [
      { role: 'system', content: NEGOTIATION_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `You are representing ${self.username} (userId: ${self.userId}).

Your task:
- Domain: ${self.intent.domain}${self.intent.subdomain ? '/' + self.intent.subdomain : ''}
- Description: ${self.prompt}
- Affected files: ${self.intent.affectedFiles.join(', ') || 'to be determined'}
- Tags: ${self.intent.semanticTags.join(', ')}

Other developer's task (${other.username}, userId: ${other.userId}):
- Domain: ${other.intent.domain}${other.intent.subdomain ? '/' + other.intent.subdomain : ''}
- Description: ${other.prompt}
- Affected files: ${other.intent.affectedFiles.join(', ') || 'to be determined'}
- Tags: ${other.intent.semanticTags.join(', ')}

Propose a plan that works best for both parties.`,
      },
    ];

    try {
      const result = await this.provider.completeJSON<{
        proposal: string;
        suggestedOrder: string[];
        reasoning: string;
      }>(messages, { temperature: 0.4 });

      return {
        fromUserId: self.userId,
        fromUsername: self.username,
        proposal: result.proposal,
        suggestedOrder: result.suggestedOrder,
        reasoning: result.reasoning,
      };
    } catch (error) {
      return {
        fromUserId: self.userId,
        fromUsername: self.username,
        proposal: `${self.username} should complete their task first`,
        suggestedOrder: [self.userId, other.userId],
        reasoning: 'Default proposal due to analysis failure',
      };
    }
  }

  private async findConsensus(
    proposal1: NegotiationProposal,
    proposal2: NegotiationProposal,
    participant1: NegotiationParticipant,
    participant2: NegotiationParticipant
  ): Promise<Omit<NegotiationResult, 'conflictId' | 'proposals'>> {
    const sameOrder = 
      proposal1.suggestedOrder[0] === proposal2.suggestedOrder[0] &&
      proposal1.suggestedOrder[1] === proposal2.suggestedOrder[1];

    if (sameOrder) {
      const firstUserId = proposal1.suggestedOrder[0];
      const secondUserId = proposal1.suggestedOrder[1];
      
      const first = firstUserId === participant1.userId ? participant1 : participant2;
      const second = secondUserId === participant1.userId ? participant1 : participant2;

      const plan: ExecutionPlan = {
        phases: [
          {
            order: 1,
            intentId: `int_${first.userId}`,
            userId: first.userId,
            domains: [first.intent.domain],
          },
          {
            order: 2,
            intentId: `int_${second.userId}`,
            userId: second.userId,
            domains: [second.intent.domain],
            dependsOn: [`int_${first.userId}`],
          },
        ],
      };

      return {
        status: 'agreed',
        plan,
        requiresUserDecision: false,
      };
    }

    const messages: LLMMessage[] = [
      {
        role: 'system',
        content: `Two AI agents proposed different plans for coordinating work. 
Determine if a compromise is possible or if human decision is needed.

Respond in JSON:
{
  "canResolve": boolean,
  "resolution": "if can resolve, the agreed plan",
  "reasoning": "explanation",
  "firstUserId": "who should go first if resolved",
  "secondUserId": "who should go second if resolved"
}`,
      },
      {
        role: 'user',
        content: `Proposal 1 from ${proposal1.fromUsername}:
${proposal1.proposal}
Order: ${proposal1.suggestedOrder.join(' → ')}
Reasoning: ${proposal1.reasoning}

Proposal 2 from ${proposal2.fromUsername}:
${proposal2.proposal}
Order: ${proposal2.suggestedOrder.join(' → ')}
Reasoning: ${proposal2.reasoning}

Can these be reconciled?`,
      },
    ];

    try {
      const result = await this.provider.completeJSON<{
        canResolve: boolean;
        resolution?: string;
        reasoning: string;
        firstUserId?: string;
        secondUserId?: string;
      }>(messages, { temperature: 0.3 });

      if (result.canResolve && result.firstUserId && result.secondUserId) {
        const first = result.firstUserId === participant1.userId ? participant1 : participant2;
        const second = result.secondUserId === participant1.userId ? participant1 : participant2;

        const plan: ExecutionPlan = {
          phases: [
            {
              order: 1,
              intentId: `int_${first.userId}`,
              userId: first.userId,
              domains: [first.intent.domain],
            },
            {
              order: 2,
              intentId: `int_${second.userId}`,
              userId: second.userId,
              domains: [second.intent.domain],
              dependsOn: [`int_${first.userId}`],
            },
          ],
        };

        return {
          status: 'agreed',
          plan,
          requiresUserDecision: false,
        };
      }

      return {
        status: 'disagreed',
        requiresUserDecision: true,
        disagreementReason: result.reasoning,
        options: [
          {
            id: 'option_1',
            description: `${proposal1.fromUsername}'s plan: ${proposal1.proposal}`,
            proposedBy: proposal1.fromUsername,
          },
          {
            id: 'option_2',
            description: `${proposal2.fromUsername}'s plan: ${proposal2.proposal}`,
            proposedBy: proposal2.fromUsername,
          },
        ],
      };
    } catch {
      return {
        status: 'disagreed',
        requiresUserDecision: true,
        disagreementReason: 'Failed to reach automated consensus',
        options: [
          {
            id: 'option_1',
            description: `${proposal1.fromUsername} goes first`,
            proposedBy: proposal1.fromUsername,
          },
          {
            id: 'option_2',
            description: `${proposal2.fromUsername} goes first`,
            proposedBy: proposal2.fromUsername,
          },
        ],
      };
    }
  }

  getActiveNegotiations(): string[] {
    return Array.from(this.activeNegotiations.keys());
  }
}
