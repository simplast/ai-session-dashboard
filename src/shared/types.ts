// ─── Event Types ───────────────────────────────────────────────

export interface EventEnvelope {
  type: HookEventType;
  sessionId: string;
  timestamp: number; // Unix ms
  source: "claude" | "codex" | "cursor";
  cwd?: string;
}

export type HookEventType =
  | "session_start"
  | "session_end"
  | "user_prompt"
  | "pre_tool_use"
  | "post_tool_use"
  | "stop"
  | "notification";

export interface SessionStartEvent extends EventEnvelope {
  type: "session_start";
  cwd: string;
}

export interface SessionEndEvent extends EventEnvelope {
  type: "session_end";
}

export interface UserPromptEvent extends EventEnvelope {
  type: "user_prompt";
  prompt: string;
  cwd: string;
}

export interface ToolUseEvent extends EventEnvelope {
  type: "pre_tool_use" | "post_tool_use";
  tool: string;
  cwd: string;
}

export interface StopEvent extends EventEnvelope {
  type: "stop";
  message?: string;
  usage?: TokenUsage;
}

export interface NotificationEvent extends EventEnvelope {
  type: "notification";
  title: string;
  message: string;
}

export type HookEvent =
  | SessionStartEvent
  | SessionEndEvent
  | UserPromptEvent
  | ToolUseEvent
  | StopEvent
  | NotificationEvent;

// ─── Token Usage ───────────────────────────────────────────────

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export interface DailyUsage {
  date: string; // "2026-06-07"
  model: string;
  inputTokens: number;
  outputTokens: number;
  sessionCount: number;
}

// ─── Session ───────────────────────────────────────────────────

export type SessionStatus = "active" | "idle" | "waiting_approval";

export interface Session {
  id: string;
  source: "claude" | "codex" | "cursor";
  cwd: string;
  projectName: string;
  status: SessionStatus;
  startedAt: number;
  lastActivityAt: number;
  lastPrompt?: string;
  lastTool?: string;
  recentEvents: HookEvent[];
  tokenUsage?: TokenUsage;
}

// ─── IPC Channels ──────────────────────────────────────────────

export const IPC_CHANNELS = {
  GET_SESSIONS: "dashboard:get-sessions",
  GET_USAGE: "dashboard:get-usage",
  GET_STATUS: "dashboard:get-status",
  JUMP_TO_SESSION: "dashboard:jump-to-session",
  INSTALL_HOOKS: "hooks:install",
  UNINSTALL_HOOKS: "hooks:uninstall",
  HOOKS_STATUS: "hooks:status",
  SESSION_UPDATED: "dashboard:session-updated",
  USAGE_UPDATED: "dashboard:usage-updated",
  NOTIFICATION: "dashboard:notification",
} as const;

// ─── App Config ────────────────────────────────────────────────

export interface AppConfig {
  port: number;
  notifications: {
    taskComplete: boolean;
    idleTimeout: boolean;
    idleTimeoutMinutes: number;
  };
  hooksInstalled: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  port: 4920,
  notifications: {
    taskComplete: true,
    idleTimeout: true,
    idleTimeoutMinutes: 10,
  },
  hooksInstalled: false,
};

// ─── API Routes ────────────────────────────────────────────────

export const API_ROUTES = {
  EVENT: "/api/event",
  SESSIONS: "/api/sessions",
  USAGE: "/api/usage",
  HEALTH: "/api/health",
} as const;
