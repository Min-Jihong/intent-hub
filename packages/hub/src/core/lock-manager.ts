import type { DomainLock, LockStatus } from '@anthropic-for-korea/intent-hub-shared';

export class LockManager {
  private locks: Map<string, DomainLock> = new Map();

  acquireLock(
    domainId: string,
    intentId: string,
    userId: string,
    username: string,
    expiresInMs?: number
  ): DomainLock | null {
    const existing = this.locks.get(domainId);
    if (existing && existing.status === 'active' && existing.userId !== userId) {
      return null;
    }

    const lock: DomainLock = {
      domainId,
      intentId,
      userId,
      username,
      acquiredAt: Date.now(),
      expiresAt: expiresInMs ? Date.now() + expiresInMs : undefined,
      status: 'active',
    };

    this.locks.set(domainId, lock);
    return lock;
  }

  releaseLock(domainId: string, userId: string): boolean {
    const lock = this.locks.get(domainId);
    if (!lock || lock.userId !== userId) {
      return false;
    }

    lock.status = 'released';
    this.locks.delete(domainId);
    return true;
  }

  releaseAllForUser(userId: string): number {
    let count = 0;
    for (const [domainId, lock] of this.locks) {
      if (lock.userId === userId) {
        this.locks.delete(domainId);
        count++;
      }
    }
    return count;
  }

  getLockForDomain(domainId: string): DomainLock | undefined {
    const lock = this.locks.get(domainId);
    if (lock && lock.status === 'active') {
      if (lock.expiresAt && Date.now() > lock.expiresAt) {
        this.locks.delete(domainId);
        return undefined;
      }
      return lock;
    }
    return undefined;
  }

  getActiveLocks(): DomainLock[] {
    const now = Date.now();
    const active: DomainLock[] = [];
    
    for (const [domainId, lock] of this.locks) {
      if (lock.status === 'active') {
        if (lock.expiresAt && now > lock.expiresAt) {
          this.locks.delete(domainId);
        } else {
          active.push(lock);
        }
      }
    }

    return active;
  }

  getLocksForUser(userId: string): DomainLock[] {
    return this.getActiveLocks().filter(lock => lock.userId === userId);
  }

  hasConflict(domainId: string, userId: string): boolean {
    const lock = this.getLockForDomain(domainId);
    return lock !== undefined && lock.userId !== userId;
  }

  findOverlappingDomains(domains: string[], userId: string): string[] {
    return domains.filter(d => this.hasConflict(d, userId));
  }
}
