import { randomUUID } from 'crypto';

export function generateId(): string {
  return randomUUID();
}

export function generateMessageId(): string {
  return `msg_${randomUUID()}`;
}

export function generateIntentId(): string {
  return `int_${randomUUID()}`;
}

export function generateConflictId(): string {
  return `cnf_${randomUUID()}`;
}

export function generateSessionId(): string {
  return `ses_${randomUUID()}`;
}
