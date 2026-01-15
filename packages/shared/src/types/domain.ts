export interface SemanticDomain {
  id: string;
  name: string;
  description?: string;
  parentId?: string;
  affectedPaths: string[];
  relatedDomains: string[];
}

export interface DomainLock {
  domainId: string;
  intentId: string;
  userId: string;
  username: string;
  acquiredAt: number;
  expiresAt?: number;
  status: LockStatus;
}

export type LockStatus = 'active' | 'pending' | 'released';

export interface DomainMap {
  projectId: string;
  domains: SemanticDomain[];
  updatedAt: number;
}

export interface Conflict {
  id: string;
  domains: string[];
  intents: string[];
  users: string[];
  detectedAt: number;
  status: ConflictStatus;
  resolution?: ConflictResolution;
}

export type ConflictStatus = 'detected' | 'negotiating' | 'escalated' | 'resolved';

export interface ConflictResolution {
  type: 'auto' | 'user';
  plan: ExecutionPlan;
  decidedAt: number;
  decidedBy?: string;
}

export interface ExecutionPlan {
  phases: ExecutionPhase[];
}

export interface ExecutionPhase {
  order: number;
  intentId: string;
  userId: string;
  domains: string[];
  dependsOn?: string[];
}
