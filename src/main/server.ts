import http from "node:http";
import { EventEmitter } from "node:events";
import express from "express";
import { HookEvent, API_ROUTES } from "../shared/types";
import { SessionManager } from "./session-manager";
import { UsageTracker } from "./usage-tracker";

export class DashboardServer extends EventEmitter {
  private app: express.Express;
  private server: http.Server | null = null;
  private port: number;
  private sessionManager: SessionManager;
  private usageTracker: UsageTracker;
  private startedAt: number = Date.now();

  constructor(port: number, sessionManager: SessionManager, usageTracker: UsageTracker) {
    super();
    this.port = port;
    this.sessionManager = sessionManager;
    this.usageTracker = usageTracker;
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware(): void {
    this.app.use(express.json());
  }

  private setupRoutes(): void {
    // POST /api/event — receive hook events from bridge scripts
    this.app.post(API_ROUTES.EVENT, async (req, res) => {
      try {
        const event = req.body as HookEvent;
        this.sessionManager.handleEvent(event);
        await this.usageTracker.recordEvent(event);
        this.emit("event", event);
        res.json({ ok: true });
      } catch (err) {
        console.error("[Server] Error processing event:", err);
        res.status(500).json({ ok: false, error: "Internal server error" });
      }
    });

    // GET /api/sessions — list active sessions
    this.app.get(API_ROUTES.SESSIONS, (_req, res) => {
      const sessions = this.sessionManager.getActiveSessions();
      res.json(sessions);
    });

    // GET /api/usage — get usage statistics, accepts ?days=7
    this.app.get(API_ROUTES.USAGE, (req, res) => {
      const daysParam = req.query.days;
      const days = daysParam ? parseInt(daysParam as string, 10) : undefined;
      const usage = this.usageTracker.getUsage(days);
      res.json(usage);
    });

    // GET /api/health — health check
    this.app.get(API_ROUTES.HEALTH, (_req, res) => {
      const uptime = Math.floor((Date.now() - this.startedAt) / 1000);
      res.json({ status: "ok", uptime });
    });
  }

  /**
   * Start the Express HTTP server, binding to 127.0.0.1 only.
   */
  async start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      try {
        this.startedAt = Date.now();
        this.server = this.app.listen(this.port, "127.0.0.1", () => {
          console.log(`[Server] Listening on http://127.0.0.1:${this.port}`);
          resolve();
        });
        this.server.on("error", reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Gracefully stop the HTTP server.
   */
  async stop(): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!this.server || !this.server.listening) {
        this.server = null;
        resolve();
        return;
      }
      this.server.close(() => {
        this.server = null;
        console.log("[Server] Stopped");
        resolve();
      });
    });
  }
}
