import type { IntentAnalysis } from '@anthropic-for-korea/intent-hub-shared';

const DOMAIN_KEYWORDS: Record<string, string[]> = {
  auth: ['login', 'logout', 'auth', 'authentication', 'oauth', 'session', 'token', 'jwt', 'password', '로그인', '인증'],
  user: ['user', 'profile', 'account', 'member', '사용자', '회원', '프로필'],
  payment: ['payment', 'pay', 'billing', 'invoice', 'checkout', 'cart', '결제', '장바구니'],
  database: ['database', 'db', 'migration', 'schema', 'model', 'entity', '데이터베이스'],
  api: ['api', 'endpoint', 'route', 'controller', 'rest', 'graphql'],
  ui: ['ui', 'component', 'button', 'form', 'modal', 'layout', 'style', 'css', '버튼', '컴포넌트'],
  test: ['test', 'spec', 'jest', 'vitest', 'e2e', 'unit', '테스트'],
  config: ['config', 'setting', 'env', 'environment', '설정'],
  docs: ['doc', 'readme', 'documentation', '문서'],
};

const SUBDOMAIN_KEYWORDS: Record<string, Record<string, string[]>> = {
  auth: {
    oauth: ['oauth', 'google', 'github', 'facebook', 'social'],
    session: ['session', 'cookie'],
    jwt: ['jwt', 'token', 'refresh'],
  },
  payment: {
    checkout: ['checkout', 'order'],
    subscription: ['subscription', 'recurring'],
  },
};

export class IntentAnalyzer {
  analyze(prompt: string): IntentAnalysis {
    const lowerPrompt = prompt.toLowerCase();
    
    let domain = 'general';
    let maxScore = 0;

    for (const [d, keywords] of Object.entries(DOMAIN_KEYWORDS)) {
      const score = keywords.filter(kw => lowerPrompt.includes(kw)).length;
      if (score > maxScore) {
        maxScore = score;
        domain = d;
      }
    }

    let subdomain: string | undefined;
    const subdomains = SUBDOMAIN_KEYWORDS[domain];
    if (subdomains) {
      let subMaxScore = 0;
      for (const [sd, keywords] of Object.entries(subdomains)) {
        const score = keywords.filter(kw => lowerPrompt.includes(kw)).length;
        if (score > subMaxScore) {
          subMaxScore = score;
          subdomain = sd;
        }
      }
    }

    const affectedFiles = this.extractAffectedFiles(prompt);
    const semanticTags = this.extractSemanticTags(lowerPrompt);
    const estimatedScope = this.estimateScope(prompt);

    return {
      domain,
      subdomain,
      affectedFiles,
      semanticTags,
      estimatedScope,
      dependencies: [],
    };
  }

  private extractAffectedFiles(prompt: string): string[] {
    const filePatterns = [
      /[\w\-\/]+\.(ts|tsx|js|jsx|json|css|scss|html|md)/gi,
      /src\/[\w\-\/]+/gi,
      /pages\/[\w\-\/]+/gi,
      /components\/[\w\-\/]+/gi,
    ];

    const files: Set<string> = new Set();
    for (const pattern of filePatterns) {
      const matches = prompt.match(pattern);
      if (matches) {
        for (const match of matches) {
          files.add(match);
        }
      }
    }

    return Array.from(files);
  }

  private extractSemanticTags(lowerPrompt: string): string[] {
    const tags: string[] = [];
    
    for (const [domain, keywords] of Object.entries(DOMAIN_KEYWORDS)) {
      for (const kw of keywords) {
        if (lowerPrompt.includes(kw)) {
          tags.push(kw);
        }
      }
    }

    return [...new Set(tags)].slice(0, 10);
  }

  private estimateScope(prompt: string): 'small' | 'medium' | 'large' {
    const length = prompt.length;
    const fileCount = (prompt.match(/\.(ts|tsx|js|jsx|json|css)/gi) ?? []).length;

    if (length < 100 && fileCount <= 1) return 'small';
    if (length < 300 && fileCount <= 3) return 'medium';
    return 'large';
  }
}
