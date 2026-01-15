import type { BaseMessage } from '../types/message.js';
import { generateMessageId } from './id.js';

export function createMessage<T extends BaseMessage>(
  type: T['type'],
  payload: Omit<T, 'type' | 'timestamp' | 'messageId'>
): T {
  return {
    type,
    timestamp: Date.now(),
    messageId: generateMessageId(),
    ...payload,
  } as T;
}

export function parseMessage(data: string): BaseMessage | null {
  try {
    const parsed = JSON.parse(data);
    if (typeof parsed.type === 'string' && typeof parsed.timestamp === 'number') {
      return parsed as BaseMessage;
    }
    return null;
  } catch {
    return null;
  }
}

export function serializeMessage(message: BaseMessage): string {
  return JSON.stringify(message);
}
