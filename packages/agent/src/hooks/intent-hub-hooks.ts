import type { HubMessage, BroadcastMessage } from '@anthropic-for-korea/intent-hub-shared';
import { HubClient } from '../connection/hub-client.js';

export interface HookContext {
  toolName: string;
  toolInput: Record<string, unknown>;
  sessionId: string;
  userId: string;
  username: string;
}

export interface HookResult {
  allow: boolean;
  message?: string;
  modifiedInput?: Record<string, unknown>;
}

export interface IntentHubHooksConfig {
  hubUrl: string;
  userId: string;
  username: string;
  projectPath: string;
  autoConnect?: boolean;
  onNotification?: (event: string, data: unknown) => void;
}

export class IntentHubHooks {
  private client: HubClient | null = null;
  private config: IntentHubHooksConfig;
  private currentIntent: string | null = null;
  private blockedDomains: Set<string> = new Set();
  private pendingDecisions: Map<string, {
    resolve: (value: string) => void;
    options: Array<{ id: string; description: string }>;
  }> = new Map();

  constructor(config: IntentHubHooksConfig) {
    this.config = config;
    if (config.autoConnect !== false) {
      this.connect();
    }
  }

  connect(): void {
    this.client = new HubClient({
      hubUrl: this.config.hubUrl,
      userId: this.config.userId,
      username: this.config.username,
      projectPath: this.config.projectPath,
      onConnected: (sessionId) => {
        console.log(`[IntentHub] Connected to hub (session: ${sessionId})`);
      },
      onDisconnected: () => {
        console.log('[IntentHub] Disconnected from hub');
      },
      onMessage: (message) => this.handleMessage(message),
      onError: (error) => {
        console.error('[IntentHub] Connection error:', error.message);
      },
    });
    this.client.connect();
  }

  disconnect(): void {
    this.client?.disconnect();
    this.client = null;
  }

  async preToolUse(context: HookContext): Promise<HookResult> {
    const editTools = ['edit', 'write', 'Edit', 'Write', 'MultiEdit'];
    
    if (!editTools.includes(context.toolName)) {
      return { allow: true };
    }

    const filePath = context.toolInput['filePath'] as string | undefined;
    if (!filePath) {
      return { allow: true };
    }

    const domain = this.inferDomainFromPath(filePath);
    
    if (this.blockedDomains.has(domain)) {
      return {
        allow: false,
        message: `⚠️ [IntentHub] This domain (${domain}) is currently being worked on by another team member. Please wait or work on a different area.`,
      };
    }

    if (!this.currentIntent && this.client?.isConnected()) {
      const prompt = `Editing file: ${filePath}`;
      this.client.submitIntent(prompt);
    }

    return { allow: true };
  }

  async postToolUse(context: HookContext, result: unknown): Promise<void> {
    const editTools = ['edit', 'write', 'Edit', 'Write', 'MultiEdit'];
    
    if (!editTools.includes(context.toolName)) {
      return;
    }
  }

  async onUserPromptSubmit(prompt: string): Promise<{ 
    modifiedPrompt?: string; 
    cancel?: boolean;
    message?: string;
  }> {
    if (!this.client?.isConnected()) {
      return {};
    }

    this.client.submitIntent(prompt);

    await this.waitForResponse(1000);

    if (this.blockedDomains.size > 0) {
      const domains = Array.from(this.blockedDomains).join(', ');
      return {
        message: `⚠️ [IntentHub] Note: The following domains are currently locked by other team members: ${domains}. Your work may be queued.`,
      };
    }

    return {};
  }

  async onStop(): Promise<void> {
    if (this.currentIntent) {
      this.currentIntent = null;
    }
    this.blockedDomains.clear();
  }

  submitDecision(conflictId: string, choice: string): void {
    const pending = this.pendingDecisions.get(conflictId);
    if (pending) {
      pending.resolve(choice);
      this.pendingDecisions.delete(conflictId);
    }
  }

  private handleMessage(message: HubMessage | BroadcastMessage): void {
    switch (message.type) {
      case 'hub:lock:acquired': {
        const payload = (message as any).payload;
        this.currentIntent = payload.intentId;
        this.config.onNotification?.('lock:acquired', {
          domains: payload.domains,
        });
        break;
      }
      
      case 'hub:lock:blocked': {
        const payload = (message as any).payload;
        for (const block of payload.blockedBy) {
          this.blockedDomains.add(block.domain);
        }
        this.config.onNotification?.('lock:blocked', {
          blockedBy: payload.blockedBy,
        });
        break;
      }

      case 'hub:negotiation:start': {
        const payload = (message as any).payload;
        this.config.onNotification?.('negotiation:start', payload);
        break;
      }

      case 'hub:negotiation:resolved': {
        const payload = (message as any).payload;
        this.blockedDomains.clear();
        this.config.onNotification?.('negotiation:resolved', payload);
        break;
      }

      case 'hub:decision:required': {
        const payload = (message as any).payload;
        this.config.onNotification?.('decision:required', payload);
        break;
      }

      case 'broadcast:lock:update': {
        const payload = (message as any).payload;
        this.blockedDomains.clear();
        for (const lock of payload.locks) {
          if (lock.username !== this.config.username) {
            this.blockedDomains.add(lock.domainId);
          }
        }
        this.config.onNotification?.('locks:updated', { locks: payload.locks });
        break;
      }

      case 'broadcast:user:joined': {
        const payload = (message as any).payload;
        this.config.onNotification?.('user:joined', payload);
        break;
      }

      case 'broadcast:user:left': {
        const payload = (message as any).payload;
        this.config.onNotification?.('user:left', payload);
        break;
      }
    }
  }

  private inferDomainFromPath(filePath: string): string {
    const lower = filePath.toLowerCase();
    
    if (lower.includes('/auth/') || lower.includes('auth.')) return 'auth';
    if (lower.includes('/user/') || lower.includes('user.')) return 'user';
    if (lower.includes('/payment/') || lower.includes('payment.')) return 'payment';
    if (lower.includes('/api/') || lower.includes('route')) return 'api';
    if (lower.includes('/component') || lower.includes('.tsx') || lower.includes('.jsx')) return 'ui';
    if (lower.includes('/test/') || lower.includes('.test.') || lower.includes('.spec.')) return 'test';
    if (lower.includes('config') || lower.includes('.env')) return 'config';
    if (lower.includes('/db/') || lower.includes('database') || lower.includes('migration')) return 'database';
    
    return 'general';
  }

  private waitForResponse(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  isConnected(): boolean {
    return this.client?.isConnected() ?? false;
  }

  getBlockedDomains(): string[] {
    return Array.from(this.blockedDomains);
  }

  getCurrentIntent(): string | null {
    return this.currentIntent;
  }
}

export function createIntentHubHooks(config: IntentHubHooksConfig): IntentHubHooks {
  return new IntentHubHooks(config);
}
