import type { SmartIntentAnalysis, SmartIntentAnalyzer } from '../llm/smart-analyzer.js';
import type { Intent } from '@anthropic-for-korea/intent-hub-shared';

export interface ActiveIntent {
  intentId: string;
  sessionId: string;
  userId: string;
  username: string;
  prompt: string;
  analysis: SmartIntentAnalysis;
  status: 'active' | 'waiting' | 'completed';
  startedAt: number;
}

export interface ConflictInfo {
  intentId1: string;
  intentId2: string;
  userId1: string;
  userId2: string;
  username1: string;
  username2: string;
  overlapDomains: string[];
  overlapFiles: string[];
  severity: 'low' | 'medium' | 'high';
  reason: string;
}

export class ConflictDetector {
  private activeIntents: Map<string, ActiveIntent> = new Map();

  constructor(private analyzer: SmartIntentAnalyzer) {}

  addIntent(intent: ActiveIntent): void {
    this.activeIntents.set(intent.intentId, intent);
  }

  removeIntent(intentId: string): void {
    this.activeIntents.delete(intentId);
  }

  getActiveIntents(): ActiveIntent[] {
    return Array.from(this.activeIntents.values()).filter(i => i.status === 'active');
  }

  async detectConflicts(newIntent: ActiveIntent): Promise<ConflictInfo[]> {
    const conflicts: ConflictInfo[] = [];
    const activeIntents = this.getActiveIntents();

    for (const existing of activeIntents) {
      if (existing.userId === newIntent.userId) continue;

      const overlap = await this.analyzer.checkOverlap(
        existing.analysis,
        newIntent.analysis
      );

      if (overlap.hasOverlap && overlap.severity !== 'none') {
        conflicts.push({
          intentId1: existing.intentId,
          intentId2: newIntent.intentId,
          userId1: existing.userId,
          userId2: newIntent.userId,
          username1: existing.username,
          username2: newIntent.username,
          overlapDomains: overlap.overlapDomains,
          overlapFiles: overlap.overlapFiles,
          severity: overlap.severity as 'low' | 'medium' | 'high',
          reason: overlap.reason,
        });
      }
    }

    return conflicts;
  }

  quickConflictCheck(newIntent: ActiveIntent): ConflictInfo[] {
    const conflicts: ConflictInfo[] = [];
    const activeIntents = this.getActiveIntents();

    for (const existing of activeIntents) {
      if (existing.userId === newIntent.userId) continue;

      const domainMatch = existing.analysis.domain === newIntent.analysis.domain;
      const subdomainMatch = existing.analysis.subdomain && 
                            newIntent.analysis.subdomain && 
                            existing.analysis.subdomain === newIntent.analysis.subdomain;
      
      const fileOverlap = existing.analysis.affectedFiles.filter(
        f => newIntent.analysis.affectedFiles.includes(f)
      );

      const tagOverlap = existing.analysis.semanticTags.filter(
        t => newIntent.analysis.semanticTags.includes(t)
      );

      let severity: 'low' | 'medium' | 'high' = 'low';
      let hasConflict = false;

      if (subdomainMatch || fileOverlap.length > 0) {
        severity = 'high';
        hasConflict = true;
      } else if (domainMatch) {
        severity = 'medium';
        hasConflict = true;
      } else if (tagOverlap.length >= 3) {
        severity = 'low';
        hasConflict = true;
      }

      if (hasConflict) {
        conflicts.push({
          intentId1: existing.intentId,
          intentId2: newIntent.intentId,
          userId1: existing.userId,
          userId2: newIntent.userId,
          username1: existing.username,
          username2: newIntent.username,
          overlapDomains: domainMatch ? [existing.analysis.domain] : [],
          overlapFiles: fileOverlap,
          severity,
          reason: subdomainMatch ? 'Same subdomain' :
                  fileOverlap.length > 0 ? 'Shared files' :
                  domainMatch ? 'Same domain' : 'Related tags',
        });
      }
    }

    return conflicts;
  }

  getIntentsByDomain(domain: string): ActiveIntent[] {
    return this.getActiveIntents().filter(i => i.analysis.domain === domain);
  }

  getIntentByUser(userId: string): ActiveIntent | undefined {
    return this.getActiveIntents().find(i => i.userId === userId);
  }
}
