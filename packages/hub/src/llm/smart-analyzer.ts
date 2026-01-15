import type { LLMProvider, LLMMessage } from './provider.js';
import type { IntentAnalysis } from '@anthropic-for-korea/intent-hub-shared';

const INTENT_ANALYSIS_PROMPT = `You are an intent analyzer for a team collaboration system. 
Analyze the user's request and extract structured information about what they want to do.

Respond in JSON format with the following structure:
{
  "domain": "main domain (e.g., auth, user, payment, database, api, ui, test, config, docs)",
  "subdomain": "specific subdomain if applicable (e.g., oauth, session, profile)",
  "affectedFiles": ["list of likely affected file paths"],
  "semanticTags": ["relevant keywords and concepts"],
  "estimatedScope": "small | medium | large",
  "dependencies": ["other domains this might depend on or affect"],
  "summary": "brief one-line summary of the intent"
}

Consider:
- What part of the system does this affect?
- What files would likely be modified?
- How complex is this task?
- What other parts of the system might be affected?`;

export interface SmartIntentAnalysis extends IntentAnalysis {
  summary: string;
  confidence: number;
}

export class SmartIntentAnalyzer {
  constructor(private provider: LLMProvider) {}

  async analyze(prompt: string, projectContext?: string): Promise<SmartIntentAnalysis> {
    const messages: LLMMessage[] = [
      { role: 'system', content: INTENT_ANALYSIS_PROMPT },
    ];

    if (projectContext) {
      messages.push({
        role: 'user',
        content: `Project context:\n${projectContext}\n\nNow analyze this request:`,
      });
    }

    messages.push({
      role: 'user',
      content: prompt,
    });

    try {
      const result = await this.provider.completeJSON<{
        domain: string;
        subdomain?: string;
        affectedFiles: string[];
        semanticTags: string[];
        estimatedScope: 'small' | 'medium' | 'large';
        dependencies: string[];
        summary: string;
      }>(messages, { temperature: 0.3 });

      return {
        domain: result.domain || 'general',
        subdomain: result.subdomain,
        affectedFiles: result.affectedFiles || [],
        semanticTags: result.semanticTags || [],
        estimatedScope: result.estimatedScope || 'medium',
        dependencies: result.dependencies || [],
        summary: result.summary || prompt.slice(0, 50),
        confidence: 0.9,
      };
    } catch (error) {
      console.error('[SmartIntentAnalyzer] LLM analysis failed, using fallback:', error);
      return this.fallbackAnalysis(prompt);
    }
  }

  private fallbackAnalysis(prompt: string): SmartIntentAnalysis {
    const lowerPrompt = prompt.toLowerCase();
    
    const domainKeywords: Record<string, string[]> = {
      auth: ['login', 'logout', 'auth', 'oauth', 'session', 'token', 'password', '로그인', '인증'],
      user: ['user', 'profile', 'account', '사용자', '회원', '프로필'],
      payment: ['payment', 'pay', 'billing', 'checkout', 'cart', '결제', '장바구니'],
      database: ['database', 'db', 'migration', 'schema', 'model'],
      api: ['api', 'endpoint', 'route', 'controller'],
      ui: ['ui', 'component', 'button', 'form', 'modal', '버튼', '컴포넌트'],
    };

    let domain = 'general';
    let maxScore = 0;

    for (const [d, keywords] of Object.entries(domainKeywords)) {
      const score = keywords.filter(kw => lowerPrompt.includes(kw)).length;
      if (score > maxScore) {
        maxScore = score;
        domain = d;
      }
    }

    return {
      domain,
      subdomain: undefined,
      affectedFiles: [],
      semanticTags: [],
      estimatedScope: 'medium',
      dependencies: [],
      summary: prompt.slice(0, 50),
      confidence: 0.5,
    };
  }

  async checkOverlap(
    intent1: SmartIntentAnalysis,
    intent2: SmartIntentAnalysis
  ): Promise<{
    hasOverlap: boolean;
    overlapDomains: string[];
    overlapFiles: string[];
    severity: 'none' | 'low' | 'medium' | 'high';
    reason: string;
  }> {
    const messages: LLMMessage[] = [
      {
        role: 'system',
        content: `You analyze whether two development intents might conflict with each other.
Consider: shared files, shared domains, logical dependencies, potential merge conflicts.

Respond in JSON:
{
  "hasOverlap": boolean,
  "overlapDomains": ["shared domains"],
  "overlapFiles": ["potentially conflicting files"],
  "severity": "none" | "low" | "medium" | "high",
  "reason": "brief explanation"
}`,
      },
      {
        role: 'user',
        content: `Intent 1:
- Domain: ${intent1.domain}${intent1.subdomain ? '/' + intent1.subdomain : ''}
- Summary: ${intent1.summary}
- Files: ${intent1.affectedFiles.join(', ') || 'unknown'}
- Tags: ${intent1.semanticTags.join(', ')}

Intent 2:
- Domain: ${intent2.domain}${intent2.subdomain ? '/' + intent2.subdomain : ''}
- Summary: ${intent2.summary}
- Files: ${intent2.affectedFiles.join(', ') || 'unknown'}
- Tags: ${intent2.semanticTags.join(', ')}

Do these intents potentially conflict?`,
      },
    ];

    try {
      return await this.provider.completeJSON(messages, { temperature: 0.2 });
    } catch {
      const sameDomain = intent1.domain === intent2.domain;
      const sharedFiles = intent1.affectedFiles.filter(f => intent2.affectedFiles.includes(f));
      
      return {
        hasOverlap: sameDomain || sharedFiles.length > 0,
        overlapDomains: sameDomain ? [intent1.domain] : [],
        overlapFiles: sharedFiles,
        severity: sameDomain ? 'medium' : sharedFiles.length > 0 ? 'low' : 'none',
        reason: sameDomain ? 'Same domain' : sharedFiles.length > 0 ? 'Shared files' : 'No overlap detected',
      };
    }
  }
}
