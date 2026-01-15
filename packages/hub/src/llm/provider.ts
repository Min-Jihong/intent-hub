export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMCompletionOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LLMCompletionResult {
  content: string;
  model: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface LLMProvider {
  name: string;
  complete(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<LLMCompletionResult>;
  completeJSON<T>(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<T>;
}

export class OpenAIProvider implements LLMProvider {
  name = 'openai';
  
  constructor(private apiKey: string, private defaultModel = 'gpt-4o-mini') {}

  async complete(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<LLMCompletionResult> {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: options?.model ?? this.defaultModel,
        messages,
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxTokens ?? 2048,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return {
      content: data.choices[0].message.content,
      model: data.model,
      usage: data.usage ? {
        promptTokens: data.usage.prompt_tokens,
        completionTokens: data.usage.completion_tokens,
        totalTokens: data.usage.total_tokens,
      } : undefined,
    };
  }

  async completeJSON<T>(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<T> {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: options?.model ?? this.defaultModel,
        messages,
        temperature: options?.temperature ?? 0.3,
        max_tokens: options?.maxTokens ?? 2048,
        response_format: { type: 'json_object' },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return JSON.parse(data.choices[0].message.content) as T;
  }
}

export class AnthropicProvider implements LLMProvider {
  name = 'anthropic';
  
  constructor(private apiKey: string, private defaultModel = 'claude-3-5-sonnet-20241022') {}

  async complete(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<LLMCompletionResult> {
    const systemMessage = messages.find(m => m.role === 'system');
    const otherMessages = messages.filter(m => m.role !== 'system');

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: options?.model ?? this.defaultModel,
        max_tokens: options?.maxTokens ?? 2048,
        system: systemMessage?.content,
        messages: otherMessages.map(m => ({
          role: m.role,
          content: m.content,
        })),
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Anthropic API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return {
      content: data.content[0].text,
      model: data.model,
      usage: data.usage ? {
        promptTokens: data.usage.input_tokens,
        completionTokens: data.usage.output_tokens,
        totalTokens: data.usage.input_tokens + data.usage.output_tokens,
      } : undefined,
    };
  }

  async completeJSON<T>(messages: LLMMessage[], options?: LLMCompletionOptions): Promise<T> {
    const result = await this.complete([
      ...messages,
      { role: 'assistant', content: '{' },
    ], options);
    
    const jsonStr = '{' + result.content;
    return JSON.parse(jsonStr) as T;
  }
}

export class MockProvider implements LLMProvider {
  name = 'mock';

  async complete(messages: LLMMessage[]): Promise<LLMCompletionResult> {
    const lastMessage = messages[messages.length - 1];
    return {
      content: `Mock response to: ${lastMessage?.content.slice(0, 50)}...`,
      model: 'mock-model',
    };
  }

  async completeJSON<T>(): Promise<T> {
    return {} as T;
  }
}

export function createProvider(type: 'openai' | 'anthropic' | 'mock', apiKey?: string): LLMProvider {
  switch (type) {
    case 'openai':
      if (!apiKey) throw new Error('OpenAI API key required');
      return new OpenAIProvider(apiKey);
    case 'anthropic':
      if (!apiKey) throw new Error('Anthropic API key required');
      return new AnthropicProvider(apiKey);
    case 'mock':
      return new MockProvider();
    default:
      throw new Error(`Unknown provider type: ${type}`);
  }
}
