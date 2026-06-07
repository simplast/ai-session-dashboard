import path from "node:path";
import {
  HookEvent,
  Session,
} from "../shared/types";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const CLEANUP_INTERVAL_MS = 60 * 1000; // 60 seconds
const MAX_RECENT_EVENTS = 20;

export class SessionManager {
  private sessions = new Map<string, Session>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Derive a human-readable project name from an absolute working directory.
   * e.g. "/Users/doer/projects/foo" -> "foo"
   */
  private static projectNameFromCwd(cwd: string): string {
    return path.basename(cwd);
  }

  /**
   * Push an event into a session's recentEvents ring buffer,
   * keeping at most MAX_RECENT_EVENTS entries.
   */
  private static pushRecentEvent(session: Session, event: HookEvent): void {
    session.recentEvents.push(event);
    if (session.recentEvents.length > MAX_RECENT_EVENTS) {
      session.recentEvents.shift();
    }
  }

  /**
   * Process an incoming hook event and update session state accordingly.
   */
  handleEvent(event: HookEvent): void {
    const { sessionId } = event;

    switch (event.type) {
      case "session_start": {
        const session: Session = {
          id: sessionId,
          source: event.source,
          cwd: event.cwd,
          projectName: SessionManager.projectNameFromCwd(event.cwd),
          status: "active",
          startedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          recentEvents: [],
        };
        SessionManager.pushRecentEvent(session, event);
        this.sessions.set(sessionId, session);
        break;
      }

      case "session_end": {
        this.sessions.delete(sessionId);
        break;
      }

      case "user_prompt": {
        let session = this.sessions.get(sessionId);
        if (!session) {
          // Auto-create session if we receive a prompt without a prior start
          session = {
            id: sessionId,
            source: event.source,
            cwd: event.cwd,
            projectName: SessionManager.projectNameFromCwd(event.cwd),
            status: "active",
            startedAt: event.timestamp,
            lastActivityAt: event.timestamp,
            recentEvents: [],
          };
          this.sessions.set(sessionId, session);
        }
        session.lastPrompt = event.prompt;
        session.lastActivityAt = event.timestamp;
        session.status = "active";
        SessionManager.pushRecentEvent(session, event);
        break;
      }

      case "pre_tool_use":
      case "post_tool_use": {
        let session = this.sessions.get(sessionId);
        if (!session) {
          session = {
            id: sessionId,
            source: event.source,
            cwd: event.cwd,
            projectName: SessionManager.projectNameFromCwd(event.cwd),
            status: "active",
            startedAt: event.timestamp,
            lastActivityAt: event.timestamp,
            recentEvents: [],
          };
          this.sessions.set(sessionId, session);
        }
        session.lastTool = event.tool;
        session.lastActivityAt = event.timestamp;
        SessionManager.pushRecentEvent(session, event);
        break;
      }

      case "stop": {
        const session = this.sessions.get(sessionId);
        if (session) {
          session.status = "idle";
          session.lastActivityAt = event.timestamp;
          if (event.usage) {
            session.tokenUsage = event.usage;
          }
          SessionManager.pushRecentEvent(session, event);
        }
        break;
      }

      case "notification": {
        const session = this.sessions.get(sessionId);
        if (session) {
          session.status = "waiting_approval";
          session.lastActivityAt = event.timestamp;
          SessionManager.pushRecentEvent(session, event);
        }
        break;
      }
    }
  }

  /**
   * Return a single session by ID, or undefined if not found.
   */
  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * Return all active sessions as an array.
   */
  getActiveSessions(): Session[] {
    return Array.from(this.sessions.values());
  }

  /**
   * Remove sessions that have been idle for longer than IDLE_TIMEOUT_MS.
   */
  private cleanup(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now - session.lastActivityAt > IDLE_TIMEOUT_MS) {
        this.sessions.delete(id);
      }
    }
  }

  /**
   * Start the periodic cleanup timer.
   */
  start(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.cleanup(), CLEANUP_INTERVAL_MS);
    // Allow the process to exit even if the timer is still active
    if (this.cleanupTimer && typeof this.cleanupTimer === "object" && "unref" in this.cleanupTimer) {
      this.cleanupTimer.unref();
    }
  }

  /**
   * Stop the periodic cleanup timer.
   */
  stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}
