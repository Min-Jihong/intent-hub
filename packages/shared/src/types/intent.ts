export interface Intent {
  id: string;
  userId: string;
  username: string;
  prompt: string;
  timestamp: number;
  analysis?: IntentAnalysis;
  status: IntentStatus;
}

export interface IntentAnalysis {
  domain: string;
  subdomain?: string;
  affectedFiles: string[];
  semanticTags: string[];
  estimatedScope: 'small' | 'medium' | 'large';
  dependencies: string[];
}

export type IntentStatus = 
  | 'pending'
  | 'analyzing'
  | 'ready'
  | 'blocked'
  | 'negotiating'
  | 'executing'
  | 'completed'
  | 'cancelled';

export interface IntentSubmission {
  prompt: string;
  userId: string;
  username: string;
}
