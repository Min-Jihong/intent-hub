export interface BaseMessage {
  type: string;
  timestamp: number;
  messageId: string;
}

export interface AgentConnectMessage extends BaseMessage {
  type: 'agent:connect';
  payload: {
    userId: string;
    username: string;
    projectPath: string;
  };
}

export interface AgentIntentSubmitMessage extends BaseMessage {
  type: 'agent:intent:submit';
  payload: {
    prompt: string;
  };
}

export interface AgentDecisionMessage extends BaseMessage {
  type: 'agent:decision';
  payload: {
    conflictId: string;
    choice: string;
  };
}

export interface AgentHeartbeatMessage extends BaseMessage {
  type: 'agent:heartbeat';
}

export type AgentMessage = 
  | AgentConnectMessage
  | AgentIntentSubmitMessage
  | AgentDecisionMessage
  | AgentHeartbeatMessage;

export interface HubConnectedMessage extends BaseMessage {
  type: 'hub:connected';
  payload: {
    sessionId: string;
    activeLocks: Array<{
      domainId: string;
      username: string;
    }>;
  };
}

export interface HubIntentReceivedMessage extends BaseMessage {
  type: 'hub:intent:received';
  payload: {
    intentId: string;
  };
}

export interface HubIntentAnalyzedMessage extends BaseMessage {
  type: 'hub:intent:analyzed';
  payload: {
    intentId: string;
    analysis: {
      domain: string;
      subdomain?: string;
      affectedFiles: string[];
      semanticTags: string[];
    };
  };
}

export interface HubLockAcquiredMessage extends BaseMessage {
  type: 'hub:lock:acquired';
  payload: {
    intentId: string;
    domains: string[];
  };
}

export interface HubLockBlockedMessage extends BaseMessage {
  type: 'hub:lock:blocked';
  payload: {
    intentId: string;
    blockedBy: Array<{
      domain: string;
      username: string;
      intentSummary: string;
    }>;
  };
}

export interface HubNegotiationStartMessage extends BaseMessage {
  type: 'hub:negotiation:start';
  payload: {
    conflictId: string;
    participants: string[];
    domains: string[];
  };
}

export interface HubNegotiationProposalMessage extends BaseMessage {
  type: 'hub:negotiation:proposal';
  payload: {
    conflictId: string;
    fromUser: string;
    proposal: string;
  };
}

export interface HubNegotiationResolvedMessage extends BaseMessage {
  type: 'hub:negotiation:resolved';
  payload: {
    conflictId: string;
    resolution: {
      type: 'auto' | 'user';
      summary: string;
      yourPhase: number;
    };
  };
}

export interface HubDecisionRequiredMessage extends BaseMessage {
  type: 'hub:decision:required';
  payload: {
    conflictId: string;
    question: string;
    options: Array<{
      id: string;
      description: string;
      proposedBy: string;
    }>;
  };
}

export interface HubErrorMessage extends BaseMessage {
  type: 'hub:error';
  payload: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type HubMessage = 
  | HubConnectedMessage
  | HubIntentReceivedMessage
  | HubIntentAnalyzedMessage
  | HubLockAcquiredMessage
  | HubLockBlockedMessage
  | HubNegotiationStartMessage
  | HubNegotiationProposalMessage
  | HubNegotiationResolvedMessage
  | HubDecisionRequiredMessage
  | HubErrorMessage;

export interface BroadcastLockUpdateMessage extends BaseMessage {
  type: 'broadcast:lock:update';
  payload: {
    locks: Array<{
      domainId: string;
      username: string;
      intentSummary: string;
    }>;
  };
}

export interface BroadcastUserJoinedMessage extends BaseMessage {
  type: 'broadcast:user:joined';
  payload: {
    userId: string;
    username: string;
  };
}

export interface BroadcastUserLeftMessage extends BaseMessage {
  type: 'broadcast:user:left';
  payload: {
    userId: string;
    username: string;
  };
}

export type BroadcastMessage = 
  | BroadcastLockUpdateMessage
  | BroadcastUserJoinedMessage
  | BroadcastUserLeftMessage;

export type Message = AgentMessage | HubMessage | BroadcastMessage;
