export interface Session {
  sessionId: string;
  userId: string;
  username: string;
  connectedAt: number;
  lastActiveAt: number;
}

export class SessionManager {
  private sessions: Map<string, Session> = new Map();

  addSession(sessionId: string, userId: string, username: string): Session {
    const session: Session = {
      sessionId,
      userId,
      username,
      connectedAt: Date.now(),
      lastActiveAt: Date.now(),
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  removeSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  getSessionByUserId(userId: string): Session | undefined {
    for (const session of this.sessions.values()) {
      if (session.userId === userId) {
        return session;
      }
    }
    return undefined;
  }

  getAllSessions(): Session[] {
    return Array.from(this.sessions.values());
  }

  updateLastActive(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActiveAt = Date.now();
    }
  }

  getActiveUserCount(): number {
    return this.sessions.size;
  }

  getActiveUsernames(): string[] {
    return Array.from(this.sessions.values()).map(s => s.username);
  }
}
